import { NotificationService } from './notification-service';

describe('NotificationService.conditionsForArticle', () => {
  it('exclut les catégories désabonnées, comme Post.toNotification', () => {
    expect(NotificationService.conditionsForArticle('bonpote', [12, 34])).toEqual([
      '\'bonpote\' in topics  && !(\'bonpote-12\' in topics) && !(\'bonpote-34\' in topics)',
    ]);
  });

  it('sans catégorie connue : topic du média seul (undefined pour createMessage)', () => {
    expect(NotificationService.conditionsForArticle('bonpote', null)).toBeUndefined();
    expect(NotificationService.conditionsForArticle('bonpote', [])).toBeUndefined();
    const [message] = NotificationService.createMessage('t', 'b', 'bonpote', '1', undefined);
    expect(message.condition).toBe('\'bonpote\' in topics ');
  });
});
