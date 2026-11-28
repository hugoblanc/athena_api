import { Logger } from '@nestjs/common';
import { lastValueFrom, timeout } from 'rxjs';
import { Content } from '../domain/content.entity';
import { PostService } from '../../providers/post-service';
import { YoutubeVideoUrl } from '../domain/youtube-video-url.value-type';

export class ContentOriginalUrlFactory {
  /** Au-delà, on n'attend plus le site du média (certains répondent en 50 s ou jamais). */
  static readonly WORDPRESS_TIMEOUT_MS = 3000;
  private readonly logger = new Logger(ContentOriginalUrlFactory.name);

  constructor(
    private readonly content: Content,
    private readonly postService?: PostService,
    private readonly timeoutMs = ContentOriginalUrlFactory.WORDPRESS_TIMEOUT_MS,
  ) {}

  /**
   * URL de l'article sur le site du média. Ne lève jamais : si l'API WordPress
   * échoue (403 Cloudflare, 410, certificat expiré) ou dépasse le timeout, on
   * renvoie un lien de repli. `null` seulement si le média n'a pas d'URL en
   * base (aucun cas en prod) : les clients PWA testent déjà `originalUrl`.
   */
  async getOriginalUrl(): Promise<string | null> {
    if (this.content.isVideo) {
      return new YoutubeVideoUrl(this.content.contentId).url;
    }

    try {
      const post = await lastValueFrom(
        this.postService
          .getPostByContent(this.content)
          .pipe(timeout(this.timeoutMs)),
      );
      if (post?.link) {
        return post.link;
      }
    } catch (error) {
      this.logger.warn(
        `Original URL fallback for ${this.content.metaMedia?.key}/${this.content.contentId}: ${error?.message ?? error}`,
      );
    }
    return this.fallbackUrl();
  }

  /**
   * `?p=<id>` est le permalien natif de WordPress : le site redirige vers
   * l'article. Sans URL de média connue, on renvoie null plutôt que de planter.
   */
  private fallbackUrl(): string | null {
    const mediaUrl = this.content.metaMedia?.url;
    if (!mediaUrl) {
      return null;
    }
    if (!this.content.contentId) {
      return mediaUrl;
    }
    return `${mediaUrl.replace(/\/$/, '')}/?p=${encodeURIComponent(this.content.contentId)}`;
  }
}
