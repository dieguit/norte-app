import {
  Inject,
  Injectable,
  Logger,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  RequestMethod,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { MASTRA, MastraModule } from '@mastra/nestjs';
import type { Mastra } from '@mastra/core/mastra';
import type { Env } from '../config/env';
import {
  WHATSAPP_ADAPTER,
  type ChatChannel,
} from '../whatsapp/whatsapp.adapter.provider';
import { createWhatsappChannel } from '../whatsapp/whatsapp-channel';
import { WhatsappLinksService } from '../whatsapp/whatsapp-links.service';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ExpensesModule } from '../expenses/expenses.module';
import { ExpensesService } from '../expenses/expenses.service';
import { IncomesModule } from '../incomes/incomes.module';
import { IncomesService } from '../incomes/incomes.service';
import { FinancesModule } from '../finances/finances.module';
import { FinancesService } from '../finances/finances.service';
import { HomeModule } from '../home/home.module';
import { HomeService } from '../home/home.service';
import { GoalsModule } from '../goals/goals.module';
import { GoalsService } from '../goals/goals.service';
import { ContributionsModule } from '../contributions/contributions.module';
import { ContributionsService } from '../contributions/contributions.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { OnboardingService } from '../onboarding/onboarding.service';
import { NotificationsCron } from './notifications.cron';
import { createMastra } from './index';
import { createTranscriber } from './transcriber';
import { ProfileModule } from '../profile/profile.module';
import { ProfileService } from '../profile/profile.service';
import { SavingsPlacesModule } from '../savings-places/savings-places.module';
import { SavingsPlacesService } from '../savings-places/savings-places.service';

@Injectable()
export class MastraLifecycle
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger('ChatChannel');

  constructor(
    @Inject(MASTRA) private readonly mastra: Mastra,
    @Inject(WHATSAPP_ADAPTER) private readonly channel: ChatChannel | null,
  ) {}

  // Baileys needs explicit connect() once channel handlers are registered; Telegram polling starts on initialize.
  async onApplicationBootstrap() {
    if (!this.channel) return;
    try {
      await this.mastra
        .getAgent('norteAgent')
        .getChannels()
        ?.initialize(this.mastra);
      await this.channel.adapter.connect?.();
    } catch (error) {
      this.logger.error(
        `Chat channel (${this.channel.key}) connection failed: ${String(error)}`,
      );
    }
  }

  async onApplicationShutdown() {
    await this.channel?.adapter.disconnect();
    await this.mastra.shutdown();
  }
}

const mastraModule = MastraModule.registerAsync({
  imports: [
    ProfileModule,
    WhatsappModule,
    ExpensesModule,
    IncomesModule,
    FinancesModule,
    HomeModule,
    GoalsModule,
    ContributionsModule,
    NotificationsModule,
    SavingsPlacesModule,
    OnboardingModule,
  ],
  inject: [
    ProfileService,
    ConfigService,
    WHATSAPP_ADAPTER,
    WhatsappLinksService,
    ExpensesService,
    IncomesService,
    FinancesService,
    HomeService,
    GoalsService,
    ContributionsService,
    NotificationsService,
    SavingsPlacesService,
    OnboardingService,
  ],
  useFactory: (
    profile: ProfileService,
    config: ConfigService<Env, true>,
    channel: ChatChannel | null,
    links: WhatsappLinksService,
    expenses: ExpensesService,
    incomes: IncomesService,
    finances: FinancesService,
    home: HomeService,
    goals: GoalsService,
    contributions: ContributionsService,
    notifications: NotificationsService,
    savingsPlaces: SavingsPlacesService,
    onboarding: OnboardingService,
  ) => {
    const webAppUrl = config.get('WEB_APP_URL', { infer: true });
    const llmEnv = {
      LLM_BASE_URL: config.get('LLM_BASE_URL', { infer: true }),
      LLM_API_KEY: config.get('LLM_API_KEY', { infer: true }),
      OPENAI_API_KEY: config.get('OPENAI_API_KEY', { infer: true }),
      GROQ_API_KEY: config.get('GROQ_API_KEY', { infer: true }),
      LLM_MODEL: config.get('LLM_MODEL', { infer: true }),
      LLM_GUARD_MODEL: config.get('LLM_GUARD_MODEL', { infer: true }),
    };
    return {
      mastra: createMastra(
        {
          ...llmEnv,
          DATABASE_URL: config.get('DATABASE_URL'),
          MASTRA_API_KEY: config.get('MASTRA_API_KEY'),
        },
        {
          services: {
            profile,
            expenses,
            incomes,
            finances,
            home,
            goals,
            contributions,
            notifications,
            savingsPlaces,
          },
          webAppUrl,
          baselineSummary: (userId) => onboarding.baselineSummary(userId),
          ...(channel
            ? {
                channels: createWhatsappChannel({
                  channel,
                  links,
                  notifications,
                  onboarding,
                  transcribe: createTranscriber(llmEnv),
                  webAppUrl: config.getOrThrow('WEB_APP_URL'),
                }),
              }
            : {}),
        },
      ),
      prefix: '/agents',
    };
  },
});

// Only the chat channel handler may set userId; client-supplied requestContext must never reach tools.
export function stripClientRequestContext(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  if (
    req.body &&
    typeof req.body === 'object' &&
    'requestContext' in req.body
  ) {
    delete (req.body as Record<string, unknown>).requestContext;
  }
  if (
    req.query &&
    typeof req.query === 'object' &&
    'requestContext' in req.query
  ) {
    const rest = { ...(req.query as Record<string, unknown>) };
    delete rest.requestContext;
    Object.defineProperty(req, 'query', {
      value: rest,
      writable: true,
      configurable: true,
    });
  }
  next();
}

@Module({
  imports: [
    mastraModule,
    WhatsappModule,
    NotificationsModule,
    OnboardingModule,
  ],
  providers: [MastraLifecycle, NotificationsCron],
  exports: [mastraModule],
})
export class MastraIntegrationModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(stripClientRequestContext)
      .forRoutes({ path: 'agents/*path', method: RequestMethod.ALL });
  }
}
