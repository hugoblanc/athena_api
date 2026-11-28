import { HttpException, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CommandBus } from '@nestjs/cqrs';
import { PostsCreatedEvent } from '../../../content/application/events/posts-created.event';
import { GeneratePodcastForContentCommand } from '../commands/generate-podcast-for-content.command';
import { isGeminiCreditsExhaustedError } from '../providers/gemini-credits';

@Injectable()
export class PodcastService {
  private logger = new Logger(PodcastService.name);

  constructor(private readonly commandBus: CommandBus) {}

  @OnEvent(PostsCreatedEvent.eventName)
  async handlePostCreated({ ids }: PostsCreatedEvent) {
    if (ids.length === 0) return;

    if (ids.length > 10) {
      this.logger.warn(`More than 10 posts created at once. Skipping automatic podcast generation.`);
      return;
    }

    this.logger.log(`Processing ${ids.length} posts for podcast generation`);

    for (const [index, id] of ids.entries()) {
      try {
        await this.commandBus.execute(new GeneratePodcastForContentCommand(id));
      } catch (error) {
        if (isGeminiCreditsExhaustedError(error)) {
          // Inutile de marteler l'API : tous les appels suivants échoueront.
          this.logger.error(
            `Podcast generation STOPPED: Gemini prepayment credits depleted (402) on content ${id}, ` +
              `${ids.length - index - 1} remaining content(s) skipped. Recharge AI Studio credits then run generate-missing-podcasts.`,
          );
          return;
        }
        if (error instanceof HttpException) {
          // Cas attendus : contenu trop court, podcast déjà existant, vidéo YouTube.
          this.logger.warn(`Skipped podcast generation for content ${id}: ${error.message}`);
        } else {
          this.logger.error(`Podcast generation failed for content ${id}: ${error?.message}`);
        }
      }
    }
  }
}
