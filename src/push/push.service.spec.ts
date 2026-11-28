import { PushService } from './push.service';

const SUB = { endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } };

describe('PushService', () => {
  let prisma: any;
  let service: PushService;

  beforeEach(() => {
    prisma = {
      pushSubscription: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn(), findUnique: jest.fn() },
      pushFollow: { delete: jest.fn().mockReturnValue(Promise.resolve()) },
    };
    service = new PushService(prisma);
  });

  it('diffuse aux abonnements globaux et aux abonnés du média', async () => {
    await service.sendToMediaFollowers('bonpote', { title: 't', body: 'b' });

    expect(prisma.pushSubscription.findMany).toHaveBeenCalledWith({
      where: { OR: [{ global: true }, { follows: { some: { mediaKey: 'bonpote' } } }] },
    });
  });

  it('un abonnement sans follow ni global ne reçoit rien (pas de « zéro follow = tout »)', async () => {
    await service.sendToMediaFollowers('bonpote', { title: 't', body: 'b' });

    const [[{ where }]] = prisma.pushSubscription.findMany.mock.calls;
    expect(JSON.stringify(where)).not.toContain('none');
  });

  it('crée un abonnement global quand le client le demande', async () => {
    await service.saveSubscription(null, { ...SUB, global: true });

    const [[args]] = prisma.pushSubscription.upsert.mock.calls;
    expect(args.create.global).toBe(true);
    expect(args.update.global).toBe(true);
  });

  it('un abonnement via « Suivre » (sans global) est créé non global et ne retire pas un global existant', async () => {
    await service.saveSubscription(null, SUB);

    const [[args]] = prisma.pushSubscription.upsert.mock.calls;
    expect(args.create.global).toBe(false);
    expect(args.update).not.toHaveProperty('global');
  });

  it('ne plus suivre un média ne touche pas global', async () => {
    prisma.pushSubscription.findUnique.mockResolvedValue({ id: 1 });

    await service.unfollow(SUB.endpoint, 'bonpote');

    expect(prisma.pushFollow.delete).toHaveBeenCalled();
    expect(prisma.pushSubscription.upsert).not.toHaveBeenCalled();
  });
});
