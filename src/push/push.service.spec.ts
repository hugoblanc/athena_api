import { PushService } from './push.service';

describe('PushService.sendToMediaFollowers', () => {
  it('cible les abonnés du média ET les abonnements sans aucun follow', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new PushService({ pushSubscription: { findMany } } as any);

    await service.sendToMediaFollowers('bonpote', { title: 't', body: 'b' });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ follows: { some: { mediaKey: 'bonpote' } } }, { follows: { none: {} } }],
      },
    });
  });
});
