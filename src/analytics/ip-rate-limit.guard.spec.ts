import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IpRateLimitGuard, RateLimit } from './ip-rate-limit.guard';

class FakeController {
  @RateLimit({ limit: 2, windowMs: 60_000 })
  create() { return; }
  @RateLimit({ limit: 2, windowMs: 60_000 })
  clap() { return; }
  list() { return; }
}

function context(handler: () => void, ip: string, forwardedFor?: string): any {
  const request = { ip, headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {} };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => FakeController,
  };
}

describe('IpRateLimitGuard', () => {
  const proto = FakeController.prototype;
  let guard: IpRateLimitGuard;

  beforeEach(() => {
    guard = new IpRateLimitGuard(new Reflector());
  });

  it('applique la limite propre à la route', () => {
    expect(guard.canActivate(context(proto.create, '1.1.1.1'))).toBe(true);
    expect(guard.canActivate(context(proto.create, '1.1.1.1'))).toBe(true);
    expect(() => guard.canActivate(context(proto.create, '1.1.1.1'))).toThrow(HttpException);
  });

  it('compte chaque route décorée séparément, et chaque IP séparément', () => {
    guard.canActivate(context(proto.create, '1.1.1.1'));
    guard.canActivate(context(proto.create, '1.1.1.1'));
    expect(guard.canActivate(context(proto.clap, '1.1.1.1'))).toBe(true);
    expect(guard.canActivate(context(proto.create, '2.2.2.2'))).toBe(true);
  });

  it('ne se laisse pas contourner par un X-Forwarded-For forgé', () => {
    guard.canActivate(context(proto.create, '1.1.1.1', 'spoof-1'));
    guard.canActivate(context(proto.create, '1.1.1.1', 'spoof-2'));
    expect(() => guard.canActivate(context(proto.create, '1.1.1.1', 'spoof-3'))).toThrow(HttpException);
  });

  it('garde la limite par défaut de 60 / minute sans décorateur', () => {
    for (let i = 0; i < 60; i++) {
      guard.canActivate(context(proto.list, '3.3.3.3'));
    }
    expect(() => guard.canActivate(context(proto.list, '3.3.3.3'))).toThrow(HttpException);
  });
});
