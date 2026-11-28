import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ContentService } from '../content/application/content.service';

@Injectable()
export class CronService {
  constructor(private contentService: ContentService) {
    //
  }

  @Cron('0 */5 * * * *')
  async cronJob() {
    this.contentService.pollingContent();
  }

  /** Vidéos YouTube : polling du flux Atom (le push PubSubHubbub ne reçoit plus rien). */
  @Cron('0 */10 * * * *')
  async youtubeCronJob() {
    await this.contentService.pollingYoutubeContent();
  }
}
