import { GUARDS_METADATA } from '@nestjs/common/constants';
import { IpRateLimitGuard } from '../analytics/ip-rate-limit.guard';
import { IdeaController } from './idea.controller';

function guardsOf(target: object): unknown[] {
  return Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
}

describe('IdeaController - rate limit', () => {
  const proto = IdeaController.prototype;

  it('n\'est pas posé sur la classe', () => {
    expect(guardsOf(IdeaController)).not.toContain(IpRateLimitGuard);
  });

  it.each(['create', 'clap', 'unclap', 'downvote', 'undownvote'])(
    'limite l\'écriture %s',
    method => {
      expect(guardsOf(proto[method])).toContain(IpRateLimitGuard);
    },
  );

  it.each(['list', 'priorities', 'getOne', 'listComments', 'addComment'])(
    'ne limite pas %s (lectures SSR de la PWA depuis une seule IP)',
    method => {
      expect(guardsOf(proto[method])).not.toContain(IpRateLimitGuard);
    },
  );
});
