import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  WHATSAPP_ADAPTER,
  type ChatChannel,
} from '../whatsapp/whatsapp.adapter.provider';
import { WhatsappLinksService } from '../whatsapp/whatsapp-links.service';
import { OnboardingService } from './onboarding.service';

@Injectable()
export class OnboardingCron {
  private readonly logger = new Logger(OnboardingCron.name);

  constructor(
    @Inject(WHATSAPP_ADAPTER) private readonly channel: ChatChannel | null,
    private readonly links: WhatsappLinksService,
    private readonly onboarding: OnboardingService,
  ) {}

  @Cron('*/15 * * * *', { waitForCompletion: true })
  async tick() {
    if (!this.channel) return;
    const { adapter } = this.channel;
    try {
      await this.onboarding.runCron(new Date(), async (userId, text) => {
        const jid = await this.links.findJidByUser(userId);
        if (!jid) throw new Error('No linked chat');
        await adapter.postMessage(await adapter.openDM(jid), text);
      });
    } catch {
      this.logger.error('Onboarding tick failed');
    }
  }
}
