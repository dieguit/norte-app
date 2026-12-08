import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { OnboardingCron } from '../onboarding/onboarding.cron';
import { ClerkAuthGuard } from '../profile/clerk-auth.guard';
import {
  WHATSAPP_ADAPTER,
  whatsappAdapterProvider,
} from './whatsapp.adapter.provider';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappLinksService } from './whatsapp-links.service';

@Module({
  imports: [DatabaseModule, OnboardingModule],
  controllers: [WhatsappController],
  providers: [
    whatsappAdapterProvider,
    WhatsappLinksService,
    ClerkAuthGuard,
    OnboardingCron,
  ],
  exports: [WHATSAPP_ADAPTER, WhatsappLinksService],
})
export class WhatsappModule {}
