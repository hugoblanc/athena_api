import { Injectable, Logger } from '@nestjs/common';
import { empty, lastValueFrom, Observable } from 'rxjs';
import { concatMap, expand, map } from 'rxjs/operators';
import { AllHtmlEntities } from 'html-entities';
import { YoutubeFeed } from '../../../core/configuration/pubsubhub/youtube-feed';
import { MetaMediaType } from '../../../meta-media/meta-media-type.enum';
import { MetaMedia } from '../../../meta-media/meta-media.entity';
import { ExternalService } from '../../../providers/external-service';
import { Content } from '../../domain/content.entity';
import { Image } from '../../domain/image.entity';
import { Item, PlaylistItemDto } from '../dto/playlist-item.dto';
import { TextFormatter } from '../providers/text-formatter.service';
import { AtomVideoEntry, parseYoutubeAtomFeed } from './youtube-atom-feed';

@Injectable()
export class YoutubeService {
  private static BASE_URL =
    'https://www.googleapis.com/youtube/v3/playlistItems';
  /** Flux Atom public des 15 dernières vidéos d'une chaîne : sans clé ni quota. */
  private static ATOM_FEED_URL = 'https://www.youtube.com/feeds/videos.xml';
  private static ATOM_FEED_TIMEOUT_MS = 10_000;
  /** Un flux de 15 vidéos pèse environ 40 Ko : 2 Mo borne largement une réponse anormale. */
  private static ATOM_FEED_MAX_BYTES = 2 * 1024 * 1024;
  private readonly logger = new Logger(YoutubeService.name);
  private htmlEntities = new AllHtmlEntities();

  constructor(
    private http: ExternalService,
    private textFormatter: TextFormatter,
  ) { }

  getItems(targetId: string, pageId: string = ''): Observable<PlaylistItemDto> {
    const config: any = {
      params: {
        part: 'snippet',
        playlistId: targetId,
        key: process.env.ATHENA_YOUTUBE_KEY,
      },
    };

    if (pageId !== '') {
      config.params.pageToken = pageId;
    }

    return this.http.get(YoutubeService.BASE_URL, config).pipe(
      map(data => {
        return data;
      }),
    );
  }

  getItem(playlistId: string, videoId: string) {
    const config: any = {
      params: {
        part: 'snippet',
        key: process.env.ATHENA_YOUTUBE_KEY,
        playlistId,
        videoId,
      },
    };

    return this.http.get(YoutubeService.BASE_URL, config).pipe(
      map((playlist: PlaylistItemDto) => {
        return playlist.items[0];
      }),
    );
  }

  /**
   * Cete methode se charge de récupérer toutes les pages l'une après l'autre
   * des résultat de la playlist "vidéo" c a d l'ensemble des vidéos d'une chaine youtube
   * @param metaMedia le metaMedia cible
   */
  getAllContentForTargetId(metaMedia: MetaMedia) {
    const content$ = this.getItems(
      this.createPlaylistIdFromChannelID(metaMedia.url),
    ).pipe(
      // Récursive observable
      expand((playlistItems: PlaylistItemDto) => {
        // Tant qu'il y a une next page
        if (playlistItems.nextPageToken) {
          return this.getItems(
            this.createPlaylistIdFromChannelID(metaMedia.url),
            playlistItems.nextPageToken,
          );
        } else {
          // Sinon terminus
          return empty();
        }
      }),
      concatMap((playlistItems: PlaylistItemDto) => {
        // On creait un tableau de content correspondant au tableau de vidéo recupéré
        const content = playlistItems.items.map((item: Item) =>
          this.createContentFromItem(metaMedia, item),
        );
        return content;
      }),
    );

    return content$;
  }

  dealWithNewFeed(
    content: Content,
    metaMedia: MetaMedia,
    youtubeFeed: YoutubeFeed,
  ): Observable<Content> {
    return this.getItem(
      this.createPlaylistIdFromChannelID(youtubeFeed.metaMediaId),
      youtubeFeed.id,
    ).pipe(
      map(item => {
        this.logger.log('New item récupéré depuis youtube');
        return this.createContentFromItem(metaMedia, item, content);
      }),
    );
  }

  createContentFromItem(
    metaMedia: MetaMedia,
    item: Item,
    existingContent?: Content,
  ): Content {
    if (item == null) {
      throw new Error('L\'item de la playlist youtube est incorrect ');
    }

    const image: Image = {
      id:
        existingContent && existingContent.image
          ? existingContent.image.id
          : null,
      url: item.snippet.thumbnails.medium.url,
      width: item.snippet.thumbnails.medium.width,
      height: item.snippet.thumbnails.medium.height,
    };

    const description = item.snippet.description;
    const plainText = this.textFormatter.htmlToText(description);

    const content: Content = new Content({
      id: existingContent ? existingContent.id : null,
      contentId: item.snippet.resourceId.videoId,
      contentType: MetaMediaType.YOUTUBE,
      title: this.htmlEntities.decode(item.snippet.title),
      description,
      plainText,
      publishedAt: new Date(item.snippet.publishedAt),
      image,
      metaMedia,
    });
    return content;
  }

  /**
   * Lit le flux Atom public de la chaîne (`metaMedia.url` = id de chaîne) et
   * renvoie les dernières vidéos sous forme de Content non sauvegardés.
   * Remplace le push PubSubHubbub, dont le callback n'est plus joignable.
   */
  async getLatestContentFromAtomFeed(metaMedia: MetaMedia): Promise<Content[]> {
    const xml: string = await lastValueFrom(
      this.http.get(YoutubeService.ATOM_FEED_URL, {
        params: { channel_id: metaMedia.url },
        responseType: 'text',
        timeout: YoutubeService.ATOM_FEED_TIMEOUT_MS,
        maxContentLength: YoutubeService.ATOM_FEED_MAX_BYTES,
      }),
    );
    const entries = await parseYoutubeAtomFeed(xml);
    return entries.map(entry => this.createContentFromAtomEntry(metaMedia, entry));
  }

  createContentFromAtomEntry(metaMedia: MetaMedia, entry: AtomVideoEntry): Content {
    // Même miniature que le chemin API YouTube (mqdefault 320x180).
    const image: Image = {
      id: null,
      url: `https://i.ytimg.com/vi/${entry.videoId}/mqdefault.jpg`,
      width: 320,
      height: 180,
    };

    return new Content({
      id: null,
      contentId: entry.videoId,
      contentType: MetaMediaType.YOUTUBE,
      title: this.htmlEntities.decode(entry.title).slice(0, 200),
      description: entry.description,
      plainText: this.textFormatter.htmlToText(entry.description),
      publishedAt: entry.publishedAt,
      image,
      metaMedia,
    });
  }

  /**
   * Pour transformer un id chaine en id playlist il suffit de remplacer le deuxième char par un U
   * @param channelId La chaine de charactère de l'id de la chaine
   */
  private createPlaylistIdFromChannelID(channelId: string) {
    const index = 1;
    const playlistID =
      channelId.substr(0, index) + 'U' + channelId.substr(index + 1);
    return playlistID;
  }
}
