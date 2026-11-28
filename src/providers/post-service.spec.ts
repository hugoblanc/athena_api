import { MetaMedia } from '../meta-media/meta-media.entity';
import { Post } from '../models/post';
import { PostService } from './post-service';

describe('PostService.convertPostToContent', () => {
  const service = new PostService(null, { htmlToText: (html: string) => html } as any);
  const raw = {
    id: 44542, date: '2026-11-27T09:24:17', date_gmt: '2026-11-27T08:24:17',
    title: { rendered: 'Titre' }, content: { rendered: '<p>Corps</p>' }, excerpt: { rendered: '' }, guid: { rendered: '' },
  };

  it('stocke les catégories WordPress du post sur le contenu', () => {
    const post = new Post({ ...raw, categories: [12, 34] });
    post.metaMedia = { key: 'bonpote' } as MetaMedia;
    expect(service.convertPostToContent(post).categories).toEqual([12, 34]);
  });

  it('null quand le post n\'a pas de catégories', () => {
    const post = new Post(raw);
    expect(service.convertPostToContent(post).categories).toBeNull();
  });
});
