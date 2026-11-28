import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ContentService } from '../content/application/content.service';
import { QUIET_FLUSH_CRON, QUIET_HOURS_TIMEZONE } from './quiet-hours';

@Injectable()
export class CronService {
  private readonly logger = new Logger(CronService.name);
  constructor(private contentService: ContentService) {
    //
  }

  @Cron('0 */5 * * * *')
  async cronJob() {
    this.contentService.pollingContent();
  }

  /** Notifications des contenus publiés pendant la plage silencieuse (22h-8h02 Paris). */
  @Cron(QUIET_FLUSH_CRON, { timeZone: QUIET_HOURS_TIMEZONE })
  async quietHoursNotificationsCronJob() {
    try {
      await this.contentService.sendQuietHoursDeferredNotifications();
    } catch (error) {
      this.logger.error(`Quiet hours - échec de l'envoi des notifications de la nuit: ${error?.message}`);
    }
  }

  /** Vidéos YouTube : polling du flux Atom (le push PubSubHubbub ne reçoit plus rien). */
  @Cron('0 */10 * * * *')
  async youtubeCronJob() {
    await this.contentService.pollingYoutubeContent();
  }
}
