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
    Object.assign(p, { id: 44542, metaMedia: bonpote, categories: [], title: { rendered: 'Titre' } });
    return p;
  }

  it('reporte la notification d\'un article ingéré à 4h (Paris)', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T03:00:00Z'));
    service.sendPostNotification(post());
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('envoie immédiatement en journée', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T10:00:00Z'));
    service.sendPostNotification(post());
    expect(notificationService.sendMessage).toHaveBeenCalledTimes(1);
    expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
  });

  it('un article ingéré par le polling de 8h00 est encore reporté (repris à 8h02)', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T07:00:03Z'));
    service.sendPostNotification(post());
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
  });

  it('le cron de 8h02 envoie les contenus de la nuit avec les bonnes bornes', async () => {
    const article = new Content({
      id: 1, contentId: '44542', contentType: MetaMediaType.WORDPRESS, title: 'Article de 5h',
      publishedAt: new Date('2026-11-28T05:00:00Z'), metaMedia: bonpote,
    });
    repository.find.mockImplementation(async ({ where }) =>
      where.contentType === MetaMediaType.WORDPRESS ? [article] : [],
    );

    await service.sendQuietHoursDeferredNotifications(new Date('2026-11-28T07:02:00Z'));

    const [wpQuery, ytQuery] = repository.find.mock.calls.map(([q]) => q.where.publishedAt.value);
    // Articles : heure murale de Paris ; vidéos : instants UTC.
    expect(wpQuery.map((d: Date) => d.toISOString())).toEqual(['2026-11-27T22:00:00.000Z', '2026-11-28T08:01:59.999Z']);
    expect(ytQuery.map((d: Date) => d.toISOString())).toEqual(['2026-11-27T21:00:00.000Z', '2026-11-28T07:01:59.999Z']);
    expect(notificationService.sendMessage).toHaveBeenCalledTimes(1);
    const [[messages]] = notificationService.sendMessage.mock.calls;
    expect(messages[0].data).toEqual(expect.objectContaining({ key: 'bonpote', id: '44542' }));
    expect(eventEmitter.emit).toHaveBeenCalledWith('webpush.broadcast', expect.objectContaining({ id: '44542' }));
  });
});
