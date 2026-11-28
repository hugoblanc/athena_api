import { NEVER, of, throwError } from 'rxjs';
import { MetaMediaType } from '../../meta-media/meta-media-type.enum';
import { MetaMedia } from '../../meta-media/meta-media.entity';
import { Content } from '../domain/content.entity';
import { ContentOriginalUrlFactory } from './content-original-url.factory';

function article(): Content {
  return new Content({
    contentId: '9274',
    contentType: MetaMediaType.WORDPRESS,
    metaMedia: { key: 'lvsl', url: 'https://lvsl.fr/' } as MetaMedia,
  });
}

describe('ContentOriginalUrlFactory', () => {
  it('renvoie le lien WordPress quand le site répond', async () => {
    const postService = { getPostByContent: () => of({ link: 'https://lvsl.fr/un-article/' }) };
    const factory = new ContentOriginalUrlFactory(article(), postService as any);
    await expect(factory.getOriginalUrl()).resolves.toBe('https://lvsl.fr/un-article/');
  });

  it('se replie sur le permalien ?p= quand le site renvoie une erreur (403, 410, certificat)', async () => {
    const postService = { getPostByContent: () => throwError(() => new Error('Request failed with status code 403')) };
    const factory = new ContentOriginalUrlFactory(article(), postService as any);
    await expect(factory.getOriginalUrl()).resolves.toBe('https://lvsl.fr/?p=9274');
  });

  it('se replie au bout du timeout quand le site ne répond pas', async () => {
    const postService = { getPostByContent: () => NEVER };
    const factory = new ContentOriginalUrlFactory(article(), postService as any, 20);
    const started = Date.now();
    await expect(factory.getOriginalUrl()).resolves.toBe('https://lvsl.fr/?p=9274');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('se replie sur l\'URL du média sans identifiant de contenu', async () => {
    const content = article();
    content.contentId = '';
    const postService = { getPostByContent: () => throwError(() => new Error('boom')) };
    const factory = new ContentOriginalUrlFactory(content, postService as any);
    await expect(factory.getOriginalUrl()).resolves.toBe('https://lvsl.fr/');
  });

  it('le timeout par défaut est d\'environ 3 s', () => {
    expect(ContentOriginalUrlFactory.WORDPRESS_TIMEOUT_MS).toBe(3000);
  });

  it('les vidéos ne font aucun appel réseau', async () => {
    const video = new Content({ contentId: 'PTWrB3cwPW0', contentType: MetaMediaType.YOUTUBE });
    const factory = new ContentOriginalUrlFactory(video);
    await expect(factory.getOriginalUrl()).resolves.toContain('PTWrB3cwPW0');
  });
});
