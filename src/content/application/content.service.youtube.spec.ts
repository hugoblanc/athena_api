import { MetaMediaType } from '../../meta-media/meta-media-type.enum';
import { MetaMedia } from '../../meta-media/meta-media.entity';
import { Content } from '../domain/content.entity';
import { ContentService } from './content.service';

const NOW = new Date('2026-11-28T10:00:00Z');
const blast = { id: 13, key: 'blast', title: 'Blast', url: 'UC__xRB5L4toU9yYawt_lIKg' } as MetaMedia;

function video(contentId: string, publishedAt: string): Content {
  return new Content({
    contentId,
    contentType: MetaMediaType.YOUTUBE,
    title: 'Vidéo ' + contentId,
    publishedAt: new Date(publishedAt),
    metaMedia: blast,
  });
}

describe('ContentService - polling YouTube', () => {
  let repository: { findOne: jest.Mock; save: jest.Mock };
  let youtubeService: { getLatestContentFromAtomFeed: jest.Mock };
  let notificationService: { sendMessage: jest.Mock };
  let eventEmitter: { emit: jest.Mock };
  let service: ContentService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    let nextId = 100;
    repository = {
      // "OLD" est déjà en base : il ne doit être ni resauvegardé ni notifié.
      findOne: jest.fn(async ({ where }) =>
        where.contentId === 'OLD' ? video('OLD', '2026-11-27T10:00:00Z') : null,
      ),
      save: jest.fn(async (c: Content) => Object.assign(c, { id: nextId++ })),
    };
    youtubeService = { getLatestContentFromAtomFeed: jest.fn() };
    notificationService = { sendMessage: jest.fn() };
    eventEmitter = { emit: jest.fn() };
    const metaMediaService = { findByType: jest.fn(async () => [blast]) };
    service = new ContentService(
      repository as any,
      metaMediaService as any,
      youtubeService as any,
      null,
      notificationService as any,
      eventEmitter as any,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('sauvegarde seulement les nouvelles vidéos et notifie les récentes', async () => {
    youtubeService.getLatestContentFromAtomFeed.mockResolvedValue([
      video('NEW', '2026-11-28T09:00:00Z'),
      video('OLD', '2026-11-27T10:00:00Z'),
      video('STALE', '2026-11-20T09:00:00Z'),
    ]);

    await service.pollingYoutubeContent();

    const saved = repository.save.mock.calls.map(([c]) => c.contentId);
    expect(saved).toEqual(['NEW', 'STALE']);
    // Une seule notification (FCM + web push) : la vidéo de moins de 24 h.
    expect(notificationService.sendMessage).toHaveBeenCalledTimes(1);
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      'webpush.broadcast',
      expect.objectContaining({ key: 'blast', title: 'Nouvelle vidéo de Blast' }),
    );
  });

  it('un second passage sur le même flux ne crée rien', async () => {
    youtubeService.getLatestContentFromAtomFeed.mockResolvedValue([
      video('OLD', '2026-11-27T10:00:00Z'),
    ]);

    await service.pollingYoutubeContent();

    expect(repository.save).not.toHaveBeenCalled();
    expect(notificationService.sendMessage).not.toHaveBeenCalled();
  });

  it('n\'interrompt pas le polling si une chaîne échoue', async () => {
    youtubeService.getLatestContentFromAtomFeed.mockRejectedValue(new Error('timeout'));
    await expect(service.pollingYoutubeContent()).resolves.toBeUndefined();
  });

  it('ne notifie rien pour un rattrapage de masse', () => {
    const batch = ['A', 'B', 'C', 'D', 'E'].map(id => video(id, '2026-11-28T09:00:00Z'));
    expect(ContentService.selectVideosToNotify(batch, NOW)).toEqual([]);
  });
});
