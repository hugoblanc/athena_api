import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { empty, forkJoin, from, Observable, of } from 'rxjs';
import { catchError, filter, flatMap, map, mergeMap, tap } from 'rxjs/operators';
import { Between, Repository } from 'typeorm';
import { YoutubeFeed } from '../../core/configuration/pubsubhub/youtube-feed';
import { Page } from '../../core/page';
import { RequestedPageValueType } from '../../core/page-number.value-type';
import { arrayMap } from '../../core/rxjs/array-map';
import { MetaMediaType } from '../../meta-media/meta-media-type.enum';
import { FormatService } from '../../helper/format/format.service';
import { MetaMedia } from '../../meta-media/meta-media.entity';
import { MetaMediaService } from '../../meta-media/meta-media.service';
import { Post } from '../../models/post';
import { NotificationService } from '../../providers/notification-service';
import { PostService } from '../../providers/post-service';
import { isQuietHours, lastQuietWindow, parisTimeToDate } from '../../providers/quiet-hours';
import { Content } from '../domain/content.entity';
import { YoutubeService } from './youtube/youtube.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PostsCreatedEvent } from './events/posts-created.event';

@Injectable()
export class ContentService {
  private static PAGER_SIZE = 10;
  /** Une vidéo plus ancienne n'est pas notifiée (rattrapage du flux au premier passage). */
  static readonly VIDEO_NOTIFICATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  /** Au-delà, on considère que c'est un rattrapage de masse et on ne notifie pas (même règle que WordPress). */
  static readonly MAX_NOTIFICATIONS_PER_BATCH = 5;

  private readonly logger = new Logger(ContentService.name);
  constructor(
    @InjectRepository(Content)
    private readonly contentRepository: Repository<Content>,
    private metaMediaService: MetaMediaService,
    private youtubeService: YoutubeService,
    private postService: PostService,
    private notificationService: NotificationService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Notification d'une nouvelle vidéo (FCM + web push).
   * Pendant la plage silencieuse (22h-8h02 Paris), rien n'est envoyé : le cron de
   * 8h02 (`sendQuietHoursDeferredNotifications`) s'en charge.
   */
  sendVideoNotification(content: Content) {
    if (this.deferDuringQuietHours(content.contentId)) {
      return;
    }
    this.dispatchVideoNotification(content);
  }

  sendPostNotification(post: Post) {
    if (this.deferDuringQuietHours(String(post.id))) {
      return;
    }
    this.notificationService.sendMessage(post.toNotification());

    if (post.metaMedia) {
      this.emitWebPush({
        title: 'Nouvel article par ' + post.metaMedia.title,
        body: FormatService.stripTags(post.getTitle()),
        key: post.metaMedia.key,
        id: post.id,
        image: post.image?.url,
      });
    }
  }

  /**
   * Cron de 8h02 (Paris) : envoie les notifications des contenus publiés pendant
   * la plage silencieuse qui vient de se terminer. Sans état en mémoire, donc
   * insensible aux redémarrages. Les articles WordPress stockent `publishedAt`
   * en heure murale de Paris (champ `date` de WordPress), les vidéos en UTC :
   * d'où deux requêtes.
   *
   * Limites connues (pas de migration pour l'instant) :
   * - Perte : le report se décide sur l'heure d'INGESTION, la reprise choisit
   *   sur l'heure de PUBLICATION. Un contenu publié juste avant 22h mais
   *   ingéré après (jusqu'à 5 min pour WordPress, 10 min pour YouTube) ou un
   *   article antidaté est reporté puis jamais repris : il n'est pas notifié.
   *   Correction propre : une colonne `content.createdAt` (date d'ingestion,
   *   `default now()`), migration à générer par Hugo, et choisir ici les
   *   contenus ingérés pendant la fenêtre (plus besoin des deux requêtes).
   * - Catégories : la reprise envoie sur le seul topic du média, sans les
   *   conditions FCM qui excluent les catégories dont l'utilisateur natif
   *   s'est désabonné (`Post.toNotification`), car les catégories ne sont pas
   *   stockées en base. Un désabonné d'une catégorie peut donc recevoir à 8h
   *   un article de cette catégorie publié la nuit.
   * - Au-delà de 5 contenus dans la nuit, seuls les 5 plus récents partent.
   */
  async sendQuietHoursDeferredNotifications(now: Date = new Date()): Promise<void> {
    const window = lastQuietWindow(now);
    const lastMs = (d: Date) => new Date(d.getTime() - 1);
    const relations = { metaMedia: true, image: true };
    const [articles, videos] = await Promise.all([
      this.contentRepository.find({
        relations,
        where: {
          contentType: MetaMediaType.WORDPRESS,
          publishedAt: Between(window.wallClockStart, lastMs(window.wallClockEnd)),
        },
      }),
      this.contentRepository.find({
        relations,
        where: {
          contentType: MetaMediaType.YOUTUBE,
          publishedAt: Between(window.start, lastMs(window.end)),
        },
      }),
    ]);

    // Les plus récents d'abord, et pas plus que le plafond d'un lot.
    const toSend = [...articles, ...videos]
      .filter(c => c.metaMedia != null)
      .sort((a, b) => this.publishedInstant(b) - this.publishedInstant(a))
      .slice(0, ContentService.MAX_NOTIFICATIONS_PER_BATCH);

    this.logger.log(
      `Quiet hours - ${articles.length + videos.length} contenu(s) publié(s) pendant la nuit, ${toSend.length} notifié(s)`,
    );

    for (const content of toSend) {
      if (content.contentType === MetaMediaType.YOUTUBE) {
        this.dispatchVideoNotification(content);
      } else {
        this.dispatchArticleNotification(content);
      }
    }
  }

  /** Instant réel de publication (les articles WordPress sont en heure murale de Paris). */
  private publishedInstant(content: Content): number {
    const date = new Date(content.publishedAt);
    if (content.contentType !== MetaMediaType.WORDPRESS) {
      return date.getTime();
    }
    return parisTimeToDate(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
      date.getUTCHours(),
    ).getTime() + (date.getUTCMinutes() * 60 + date.getUTCSeconds()) * 1000;
  }

  private deferDuringQuietHours(contentId: string): boolean {
    if (!isQuietHours(new Date())) {
      return false;
    }
    this.logger.log(`Quiet hours - notification de ${contentId} reportée à 8h02`);
    return true;
  }

  private dispatchVideoNotification(content: Content) {
    const title = 'Nouvelle vidéo de ' + content.metaMedia.title;
    this.notificationService.sendMessage(
      NotificationService.createMessage(
        title,
        content.title,
        content.metaMedia.key,
        content.id.toString(),
        undefined,
        content.image?.url,
      ),
    );
    this.emitWebPush({
      title,
      body: FormatService.stripTags(content.title),
      key: content.metaMedia.key,
      id: content.id,
      image: content.image?.url,
    });
  }

  /**
   * Notification d'article reconstruite depuis le Content (cron de 8h02). Même
   * forme que `Post.toNotification` (id = id WordPress), SANS les conditions
   * d'exclusion par catégorie : les catégories ne sont pas stockées en base
   * (limite documentée sur `sendQuietHoursDeferredNotifications`).
   */
  private dispatchArticleNotification(content: Content) {
    const title = 'Nouvel article par ' + content.metaMedia.title;
    this.notificationService.sendMessage(
      NotificationService.createMessage(
        title,
        content.title,
        content.metaMedia.key,
        content.contentId,
        undefined,
        content.image?.url,
      ),
    );
    this.emitWebPush({
      title,
      body: FormatService.stripTags(content.title),
      key: content.metaMedia.key,
      id: content.contentId,
      image: content.image?.url,
    });
  }

  /**
   * Web push (PWA) en plus de FCM. Découplé via event (listener dans
   * PushModule) pour éviter un couplage dur.
   */
  private emitWebPush(payload: { title: string; body: string; key: string; id: string | number; image?: string }) {
    this.eventEmitter.emit('webpush.broadcast', payload);
  }

  /**
   * Cette methode permet d'initialiser le contenu d'un media youtube
   * En mettant l'id de la playlist dans le champ 'url' du metamedia et en appelant
   * cette route (initMediaCOntent) l'api se charge d'intégrer l'ensemble des videos du média en question
   * @param mediaKey le media cible a initialiser
   */
  initMediaContent(mediaKey: string) {
    let tmpMetaMedia;
    const metaMedia$ = from(this.metaMediaService.findByKey(mediaKey)).pipe(
      // On vérifie que le metaMedia n'est pas null
      filter((metaMedia: MetaMedia) => {
        tmpMetaMedia = metaMedia; // On stock dans une variable temporaire pour réutilise dans les autres appel
        const isNull = metaMedia != null;
        // Si c'est null on peut rien faire
        if (!isNull) {
          this.logger.error(
            `Le metamedia de clé: ${mediaKey} n'a pas été trouvé`,
          );
        }
        return isNull;
      }),
      // Récupération du contenu en bdd du metamedia
      mergeMap(metaMedia => this.findByMediaKey(metaMedia.key)),
      // On vérifie qu'il n'y a pas déjà de contenu pour le metaMEdia en question'
      filter((contents: Content[]) => {
        // S'il y a deja du contenu on ne doit rien faire car déjà init
        const contentIsEmpty = contents.length === 0;
        if (!contentIsEmpty) {
          this.logger.log(
            `Le metaMedia ${tmpMetaMedia.key} à déjà été initialisé `,
          );
        }
        return contentIsEmpty;
      }),
      // Si tout les filtre sont passé on récupère le contenu du media
      mergeMap(() => {
        let getContent$;
        // On doit gérer l'initailisation en fonction des cas
        // Si c'est une init youtube c'est pas comme une init wordpress
        switch (tmpMetaMedia.type) {
          case MetaMediaType.YOUTUBE:
            getContent$ = this.youtubeService.getAllContentForTargetId(
              tmpMetaMedia,
            );
            break;
          case MetaMediaType.WORDPRESS:
            getContent$ = this.postService.getContent(tmpMetaMedia);
            break;
          default:
            this.logger.error(
              'Ce type de meta media n\'est pas géré par la méthode d\'initialisation',
            );
            break;
        }

        return getContent$;
      }),
      // Finalement on sauvegarde ça en bdd
      mergeMap((content: Content) => this.save(content)),
    );

    return metaMedia$;
  }

  public async pollingContent() {
    this.logger.log('Polling - triggered');

    const metaMedias$ = from(
      this.metaMediaService.findByType(MetaMediaType.WORDPRESS),
    );

    metaMedias$
      .pipe(
        arrayMap(metaMedia => this.savePostContent(metaMedia)),
        tap((postContents: { content: Content; post: Post }[]) =>
          this.postCreationSideEffects(postContents),
        ),
        catchError((error) => {
          this.logger.error('Polling - error occurred', error);
          return of([]);
        }),
      )
      .subscribe((postContents: { content: Content; post: Post }[]) => {
        if (postContents.length > 0) {
          this.logger.log('Polling - success');
          postContents.forEach(pC =>
            this.logger.log('Content id: ' + pC.content.id),
          );
        } else {
          this.logger.log('Polling - success - No content');
        }
      });
  }

  /**
   * Ingestion YouTube par polling du flux Atom public de chaque chaîne.
   * Déduplication par `contentId` (id de vidéo), puis même notification que le
   * chemin PubSubHubbub (`sendVideoNotification` : FCM + web push).
   */
  public async pollingYoutubeContent(): Promise<void> {
    const metaMedias = await this.metaMediaService.findByType(
      MetaMediaType.YOUTUBE,
    );

    for (const metaMedia of metaMedias) {
      try {
        const contents = await this.youtubeService.getLatestContentFromAtomFeed(
          metaMedia,
        );
        const created = await this.saveNewContents(contents);
        const toNotify = ContentService.selectVideosToNotify(created, new Date());
        toNotify.forEach(content => this.sendVideoNotification(content));
        this.logger.log(
          `Youtube polling - ${metaMedia.key}: ${created.length} nouvelle(s) vidéo(s), ${toNotify.length} notifiée(s)`,
        );
      } catch (error) {
        this.logger.error(
          `Youtube polling failed for metaMedia: ${metaMedia.key}`,
          error?.message,
        );
      }
    }
  }

  /** Sauvegarde uniquement les contenus absents en base (dédup par contentId). */
  async saveNewContents(contents: Content[]): Promise<Content[]> {
    const created: Content[] = [];
    for (const content of contents) {
      const existing = await this.findByContentId(content.contentId);
      if (existing == null) {
        created.push(await this.save(content));
      }
    }
    return created;
  }

  /**
   * Vidéos à notifier parmi celles qui viennent d'être créées : seulement les
   * récentes (le flux contient les 15 dernières vidéos), et rien si le lot est
   * un rattrapage de masse.
   */
  static selectVideosToNotify(created: Content[], now: Date): Content[] {
    const fresh = created.filter(
      c =>
        now.getTime() - new Date(c.publishedAt).getTime() <=
        ContentService.VIDEO_NOTIFICATION_MAX_AGE_MS,
    );
    return fresh.length < ContentService.MAX_NOTIFICATIONS_PER_BATCH ? fresh : [];
  }

  public async dealWithAtomFeed(feed: YoutubeFeed) {
    const metaMedia = await this.metaMediaService.findByRessource(
      feed.metaMediaId,
    );
    const content = await this.findByContentId(feed.id);

    // Si on ne trouve pas le meta media c'est surement une mauvaise playlist
    if (metaMedia == null) {
      this.logger.warn(
        'Athena - Youtube playlist feed not recognized: ' + feed.metaMediaId,
      );
      return;
    }

    let dealWithFeed$: Observable<Content>;
    if (feed instanceof YoutubeFeed) {
      this.logger.log('Youtube feed detected');
      dealWithFeed$ = this.youtubeService.dealWithNewFeed(
        content,
        metaMedia,
        feed,
      );
    } else {
      dealWithFeed$ = empty();
    }

    const saveAndNotif$ = dealWithFeed$.pipe(
      flatMap(contentFeed => from(this.save(contentFeed))),
      filter(() => content == null),
      filter(data => data != null),
      tap((currentContent: Content) =>
        this.sendVideoNotification(currentContent),
      ),
    );

    saveAndNotif$.subscribe((finalContent: Content) => {
      this.logger.log('Youtube content edita ' + finalContent.id);
    });
  }

  save(content: Content): Promise<Content> {
    this.logger.log('Save Content contentId: ' + content.contentId);
    return this.contentRepository.save(content);
  }

  findAll(): Promise<Content[]> {
    return this.contentRepository.find();
  }

  async findLastContent() {
    return this.contentRepository.find({
      order: {
        publishedAt: 'DESC',
      },
      select: {
        id: true,
        contentId: true,
        title: true,
        publishedAt: true,
      },
      take: 20,
    });
  }

  findById(id: number): Promise<Content> {
    return this.contentRepository.findOne({
      relations: { image: true, metaMedia: true, audio: true },
      where: { id },
    });
  }

  findByContentId(id: string): Promise<Content> {
    this.logger.log('Find content by content id: ' + id);
    return this.contentRepository.findOne({
      relations: { image: true, metaMedia: true },
      where: { contentId: id },
    });
  }

  /**
   * Cette methode renvoi une liste de content pour un meta meia cible
   *
   * @param key la clé du metamedia cible
   */
  async findByMediaKey(key: string): Promise<Content[]> {
    const all = await this.metaMediaService.findAll();
    const metaMedia = await this.metaMediaService.findByKey(key);
    if (metaMedia == null) {
      throw new NotFoundException(`La clé ${key} est introuvable`);
    }
    return this.contentRepository.find({
      relations: ['image', 'metaMedia'],
      where: { metaMedia: { id: metaMedia.id } },
      order: { publishedAt: 'DESC' },
    });
  }

  /**
   * Cette methode renvoi une liste de content pour un meta meia cible
   * @param key la clé du metamedia cible
   */
  async findPageByMediaKey(
    key: string,
    pageNumber: number,
  ): Promise<Page<Content>> {
    const requestPage = new RequestedPageValueType(
      pageNumber,
      ContentService.PAGER_SIZE,
    );
    // On s'assure au préalable que cette requète a du sens
    // C-a-d que metamedia n'est pas null
    const metaMedia = await this.metaMediaService.findByKey(key);
    if (metaMedia == null) {
      throw new NotFoundException(`La clé ${key} est introuvable`);
    }

    // Recherche des "PAGER_SIZE" élements a partir de la page "pageNumber"
    const [contents, count] = await this.contentRepository.findAndCount({
      where: { metaMedia: { id: metaMedia.id } },
      relations: ['image', 'metaMedia'],
      order: {
        publishedAt: 'DESC',
      },
      skip: ContentService.PAGER_SIZE * pageNumber,
      take: ContentService.PAGER_SIZE,
    });

    this.logger.log('Get page content clé: ' + key + ' page:' + pageNumber);
    const page = new Page<Content>(requestPage, contents, count);

    return page;
  }

  /**
   * Cette methode permet de récupérer les dernier post pour un metamedia données
   * @param metaMedia le metaMedia actuellement parcourus
   */
  private savePostContent(
    metaMedia: MetaMedia,
  ): Observable<{ content: Content; post: Post }[]> {
    // Récupération des post
    const getAndSave$ = this.postService.getPosts(metaMedia.url).pipe(
      mergeMap((posts: Post[]) => {
        // Transformation de l'ensemble des posts en tableau d'observable avec le metaMedia valorisé
        const checkSavePosts$ = posts.map(p => {
          p.metaMedia = metaMedia;
          return this.checkAndSave(p);
        });
        // Résolution parallélisé du tableau
        return forkJoin(checkSavePosts$);
      }),
      map((contents: { content: Content; post: Post }[] | null[]) =>
        contents.filter(c => c != null),
      ),
      catchError((error) => {
        this.logger.error(
          `Failed to fetch posts for metaMedia: ${metaMedia.key}`,
          error.message,
        );
        return of([]);
      }),
    );

    return getAndSave$;
  }

  /**
   * Cette methode a pour objectif de créer un observable qui va chercher le content en db pour voir si
   * il est présent, ensuite si le contenu est présent en bdd on s'arrète la, sinon on continue
   * @param metaMedia le metaMedia acutallement parcourru
   * @param post le post du meta media en question
   */
  private checkAndSave(
    post: Post,
  ): Observable<{ content: Content; post: Post }> {
    // Conversion de la promise en observable
    return from(this.findByContentId(post.id.toString())).pipe(
      // SI non on le sauvegarde après conversion du post en content
      mergeMap(existing => {
        if (existing == null) {
          return from(
            this.save(this.postService.convertPostToContent(post)),
          ).pipe(map((content: Content) => ({ content, post })));
        } else {
          return of(null);
        }
      }),
    );
  }

  private postCreationSideEffects(
    postContents: { content: Content; post: Post }[],
  ): void {
    if (postContents.length < ContentService.MAX_NOTIFICATIONS_PER_BATCH) {
      postContents.forEach(pC => this.sendPostNotification(pC.post));
    }

    const ids = postContents.map(pC => pC.content.id);

    this.eventEmitter.emit(
      PostsCreatedEvent.eventName,
      new PostsCreatedEvent(ids),
    );
  }
}
