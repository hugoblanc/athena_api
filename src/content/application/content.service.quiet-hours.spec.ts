import { MetaMediaType } from '../../meta-media/meta-media-type.enum';
import { MetaMedia } from '../../meta-media/meta-media.entity';
import { Post } from '../../models/post';
import { Content } from '../domain/content.entity';
import { ContentService } from './content.service';

const bonpote = { id: 10, key: 'bonpote', title: 'Bon Pote' } as MetaMedia;

describe('ContentService - plage silencieuse', () => {
  let repository: { find: jest.Mock };
  let notificationService: { sendMessage: jest.Mock };
  let eventEmitter: { emit: jest.Mock };
  let service: ContentService;

  beforeEach(() => {
    repository = { find: jest.fn() };
    notificationService = { sendMessage: jest.fn() };
    eventEmitter = { emit: jest.fn() };
    service = new ContentService(
      repository as any, null, null, null, notificationService as any, eventEmitter as any,
    );
  });

  afterEach(() => jest.useRealTimers());

  function post(): Post {
    const p = Object.create(Post.prototype) as Post;
    Object.assign(p, { id: 44542, metaMedia: bonpote, categories: [12], title: { rendered: 'Titre' } });
    return p;
  }

  function video(createdAt: string): Content {
    return new Content({
      id: 7, contentId: 'PTWrB3cwPW0', contentType: MetaMediaType.YOUTUBE, title: 'Vidéo',
      metaMedia: bonpote, createdAt: new Date(createdAt),
    });
  }

  it('reporte la notification d\'un contenu ingéré à 4h (Paris)', () => {
    service.sendPostNotification(post(), new Date('2026-11-28T03:00:00Z'));
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('décide sur l\'heure d\'ingestion, pas sur l\'heure d\'envoi', () => {
    // Ingéré à 22h00 (publié à 21h57, peu importe) : reporté même si l'envoi a lieu plus tard.
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T10:00:00Z'));
    service.sendVideoNotification(video('2026-11-27T21:00:05Z'));
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
  });

  it('envoie immédiatement un contenu ingéré en journée', () => {
    service.sendPostNotification(post(), new Date('2026-11-28T10:00:00Z'));
    service.sendVideoNotification(video('2026-11-28T07:02:01Z')); // 8h02:01
    expect(notificationService.sendMessage).toHaveBeenCalledTimes(2);
    expect(eventEmitter.emit).toHaveBeenCalledTimes(2);
  });

  it('un contenu ingéré par le polling de 8h00 est encore reporté (repris à 8h02)', () => {
    service.sendPostNotification(post(), new Date('2026-11-28T07:00:03Z'));
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
  });

  it('sans date d\'ingestion, se rabat sur l\'heure courante', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T03:00:00Z'));
    service.sendPostNotification(post());
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
  });

  it('le cron de 8h02 reprend les contenus ingérés pendant la plage', async () => {
    const article = new Content({
      id: 1, contentId: '44542', contentType: MetaMediaType.WORDPRESS, title: 'Article de 5h',
      publishedAt: new Date('2026-11-28T05:00:00Z'), createdAt: new Date('2026-11-28T04:00:10Z'),
      metaMedia: bonpote,
    });
    repository.find.mockResolvedValue([article]);

    await service.sendQuietHoursDeferredNotifications(new Date('2026-11-28T07:02:30Z'));

    const [[query]] = repository.find.mock.calls;
    // Même critère que le report : l'heure d'ingestion, sur [22h, 8h02[ Paris.
    expect(query.where.createdAt.value.map((d: Date) => d.toISOString())).toEqual([
      '2026-11-27T21:00:00.000Z',
      '2026-11-28T07:01:59.999Z',
    ]);
    // Garde-fou : pas l'historique dont createdAt vaut la date de migration.
    expect(query.where.publishedAt.value.toISOString()).toBe('2026-11-26T21:00:00.000Z');
    expect(query.order).toEqual({ id: 'DESC' });
    expect(notificationService.sendMessage).toHaveBeenCalledTimes(1);
    const [[messages]] = notificationService.sendMessage.mock.calls;
    expect(messages[0].data).toEqual(expect.objectContaining({ key: 'bonpote', id: '44542' }));
    expect(eventEmitter.emit).toHaveBeenCalledWith('webpush.broadcast', expect.objectContaining({ id: '44542' }));
  });

  it('la reprise de 8h02 garde les conditions de catégorie de l\'article', async () => {
    const withCategories = new Content({
      id: 2, contentId: '44600', contentType: MetaMediaType.WORDPRESS, title: 'Avec catégories',
      categories: [12], metaMedia: bonpote,
    });
    const legacy = new Content({
      id: 1, contentId: '44500', contentType: MetaMediaType.WORDPRESS, title: 'Ingéré avant la migration',
      categories: null, metaMedia: bonpote,
    });
    repository.find.mockResolvedValue([withCategories, legacy]);

    await service.sendQuietHoursDeferredNotifications(new Date('2026-11-28T07:02:30Z'));

    const conditions = notificationService.sendMessage.mock.calls.map(([messages]) => messages[0].condition);
    expect(conditions).toEqual([
      '\'bonpote\' in topics  && !(\'bonpote-12\' in topics)',
      '\'bonpote\' in topics ',
    ]);
  });

  it('le cron de 8h02 n\'envoie pas plus de 5 notifications', async () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map(id => new Content({
      id, contentId: String(id), contentType: MetaMediaType.WORDPRESS, title: 'A' + id, metaMedia: bonpote,
    }));
    repository.find.mockResolvedValue(many);

    await service.sendQuietHoursDeferredNotifications(new Date('2026-11-28T07:02:30Z'));

    expect(notificationService.sendMessage).toHaveBeenCalledTimes(5);
  });
});
