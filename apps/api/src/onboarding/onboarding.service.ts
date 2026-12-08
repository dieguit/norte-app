import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getPostHog } from '../analytics/posthog';
import { DAY_MS, todayInArgentina } from '../argentina-time';
import type { Env } from '../config/env';
import { resolveModel, roles } from '../config/llm.config';
import { createOnboardingExtractor } from './extractor';
import { FxService } from './fx.service';
import * as machine from './onboarding.machine';
import { OnboardingRepository } from './onboarding.repository';
import type {
  InboundMessage,
  MachineResult,
  OnboardingEvent,
  SessionState,
} from './onboarding.types';

type Post = (text: string) => Promise<unknown>;
const outbox = (replies: string[]) =>
  replies.map((text) => ({ id: randomUUID(), text }));

function cardsOfferDue(session: SessionState, now: Date) {
  return (
    session.path === 'basic' &&
    session.cardsOffer === 'none' &&
    session.completedAt &&
    now.getTime() - session.completedAt.getTime() >= DAY_MS
  );
}

function elapsedSincePrompt(session: SessionState, now: Date) {
  const { lastPromptAt, lastInboundAt } = session;
  if (!lastPromptAt || (lastInboundAt && lastPromptAt <= lastInboundAt)) return;
  return now.getTime() - lastPromptAt.getTime();
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);
  private extractor?: ReturnType<typeof createOnboardingExtractor>;
  private readonly fx = new FxService();
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(
    private readonly repo: OnboardingRepository,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async route(userId: string): Promise<'onboarding' | 'agent'> {
    if (!(await this.repo.hasBaseline(userId))) return 'onboarding';
    return this.needsOnboarding(await this.repo.getSession(userId))
      ? 'onboarding'
      : 'agent';
  }

  baselineSummary(userId: string) {
    return this.repo.baselineSummary(userId);
  }

  isProcessed(userId: string, messageId: string) {
    return this.repo.isProcessed(userId, messageId);
  }

  async playlistTarget(token: string): Promise<string | null> {
    const url = this.config.get('PLAYLIST_URL', { infer: true });
    if (!url) return null;
    const userId = await this.repo.findUserIdByPlaylistToken(token);
    if (!userId) return null;
    this.capture(
      userId,
      'playlist_click',
      (await this.repo.getSession(userId))?.stage,
    );
    return url;
  }

  async start(
    userId: string,
    opts: { name?: string },
    post: Post,
  ): Promise<void> {
    try {
      await this.inTurn(userId, async () => {
        if (!(await this.repo.hasBaseline(userId)))
          await this.ensureStarted(userId, opts);
        await this.deliver(userId, post);
      });
    } catch {
      this.logger.warn(`Onboarding start failed for ${userId}`);
    }
  }

  handle(
    userId: string,
    batch: InboundMessage[],
    post: Post,
  ): Promise<{ consumed: string[] }> {
    return this.inTurn(userId, async () => {
      const consumed = new Set<string>();
      let passing = false;
      if (batch.length && !(await this.repo.hasBaseline(userId)))
        await this.ensureStarted(userId, {});
      for (const msg of batch) {
        if (passing) {
          if (await this.isProcessed(userId, msg.id)) consumed.add(msg.id);
        } else if ((await this.processMessage(userId, msg)) === 'handled') {
          consumed.add(msg.id);
        } else {
          passing = true;
        }
      }
      await this.deliver(userId, post);
      return { consumed: [...consumed] };
    });
  }

  async runCron(
    now: Date,
    send: (userId: string, text: string) => Promise<void>,
  ): Promise<void> {
    for (const { userId } of await this.repo.cronCandidates(now)) {
      await this.inTurn(userId, async () => {
        const post = (text: string) => send(userId, text);
        const pending = await this.repo.pendingOutbox(userId);
        if (pending.length) {
          await this.deliver(userId, post, now, pending);
          return;
        }
        const session = await this.repo.getSession(userId);
        if (!session) return;
        const kind = this.timerDue(session, now);
        if (!kind) return;
        const next: SessionState =
          kind === 'cards_offer'
            ? { ...session, cardsOffer: 'sent', cardsOfferSentAt: now }
            : { ...session, nudgeCount: kind === 'idle' ? 1 : 2 };
        const claimed = await this.repo.saveSession(session.revision, next, {
          outbox: outbox([machine.cronText(kind, session)]),
          processedIds: [],
        });
        if (!claimed) return;
        if (kind === 'idle')
          this.capture(userId, 'onboarding_cortado', session.stage);
        await this.deliver(userId, post, now);
      }).catch(() => this.logger.warn(`Onboarding timer failed for ${userId}`));
    }
  }

  private timerDue(
    session: SessionState,
    now: Date,
  ): Parameters<typeof machine.cronText>[0] | undefined {
    if (session.status === 'completed')
      return cardsOfferDue(session, now) ? 'cards_offer' : undefined;
    const { nudgeCount, stage } = session;
    const elapsed = elapsedSincePrompt(session, now);
    if (elapsed === undefined) return;
    if (nudgeCount <= 1 && elapsed >= DAY_MS) return 'retry';
    if (stage >= 1 && nudgeCount === 0 && elapsed >= 15 * 60_000) return 'idle';
  }

  private needsOnboarding(session: SessionState | null) {
    return (
      session &&
      ((session.mode === 'cards_followup' && session.status === 'active') ||
        session.cardsOffer === 'sent')
    );
  }

  private deps(session: SessionState, now: Date): machine.MachineDeps {
    const base = this.config.get('API_PUBLIC_URL', { infer: true });
    if (!this.extractor) {
      const env = {
        LLM_BASE_URL: this.config.get('LLM_BASE_URL', { infer: true }),
        LLM_API_KEY: this.config.get('LLM_API_KEY', { infer: true }),
        OPENAI_API_KEY: this.config.get('OPENAI_API_KEY', { infer: true }),
        GROQ_API_KEY: this.config.get('GROQ_API_KEY', { infer: true }),
      };
      this.extractor = createOnboardingExtractor(
        resolveModel(roles.extractor, env, {
          cacheKey: 'onboarding-extractor',
        }),
      );
    }
    return {
      now,
      extractor: this.extractor,
      fx: this.fx,
      playlistUrl:
        base && this.config.get('PLAYLIST_URL', { infer: true })
          ? `${base.replace(/\/$/, '')}/r/playlist/${session.playlistToken}`
          : undefined,
    };
  }

  private async ensureStarted(userId: string, opts: { name?: string }) {
    const now = new Date();
    const session =
      (await this.repo.getSession(userId)) ??
      (await this.repo.createSession(machine.newSession(userId, now, opts)));
    if (session.revision !== 0) return;
    const result = await machine.start(session, this.deps(session, now));
    if (
      await this.repo.saveSession(session.revision, result.session, {
        outbox: outbox(result.replies),
        processedIds: [],
      })
    )
      this.captureEvents(result);
  }

  private async processMessage(
    userId: string,
    msg: InboundMessage,
  ): Promise<MachineResult['outcome']> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await this.repo.getSession(userId);
      if (await this.isProcessed(userId, msg.id)) return 'handled';
      if (
        !session ||
        (!this.needsOnboarding(session) &&
          (await this.repo.hasBaseline(userId)))
      )
        return 'pass';
      const now = new Date();
      const result = await this.stepMessage(userId, session, msg, now);
      const status = await this.persistTurn(session, result, now, msg.id);
      if (status === 'conflict') continue;
      if (status === 'already') return 'handled';
      if (session.nudgeCount > 0)
        this.capture(userId, 'onboarding_retomado', session.stage);
      return result.outcome;
    }
    throw new Error('Onboarding revision conflict after retry');
  }

  private async stepMessage(
    userId: string,
    session: SessionState,
    msg: InboundMessage,
    now: Date,
  ): Promise<MachineResult> {
    try {
      return await machine.step(session, msg, this.deps(session, now));
    } catch (error) {
      this.logger.error(
        `Onboarding message failed for ${userId}`,
        error instanceof Error ? error.stack : undefined,
      );
      const technical =
        error instanceof Error &&
        /abort|network|timeout|rate.?limit|429|5\d\d|fetch failed|econn/i.test(
          `${error.name} ${error.message}`,
        );
      return {
        session,
        replies: [
          technical
            ? 'Tuve un problema técnico, probá de nuevo en un ratito.'
            : `Uy, no te entendí bien 🙈 ¿Me lo decís de otra forma?\n${machine.resumePrompt(session)[0]}`,
        ],
        events: [],
        outcome: 'handled',
      };
    }
  }

  private async persistTurn(
    session: SessionState,
    result: MachineResult,
    now: Date,
    messageId: string,
  ) {
    const next: SessionState = {
      ...result.session,
      revision: session.revision,
      lastInboundAt: now,
      nudgeCount: 0,
    };
    const web =
      this.config.get('WEB_APP_URL', { infer: true })?.replace(/\/$/, '') ?? '';
    const replies = result.replies.map((text) =>
      text.replaceAll('{{DASHBOARD_URL}}', `${web}/app`),
    );
    if (result.publish === 'baseline')
      return this.publishTurnBaseline(
        next,
        result,
        now,
        replies,
        messageId,
        session.startedAt,
      );
    const saved =
      result.publish === 'cards'
        ? await this.repo.publishCards(next, replies.join('\n\n'), messageId)
        : await this.repo.saveSession(session.revision, next, {
            outbox: outbox(replies),
            processedIds: result.outcome === 'handled' ? [messageId] : [],
          });
    if (!saved) return 'conflict';
    this.captureEvents(result);
    return 'saved';
  }

  private async publishTurnBaseline(
    next: SessionState,
    result: MachineResult,
    now: Date,
    replies: string[],
    messageId: string,
    startedAt: Date,
  ) {
    const preview = next.draft.preview;
    if (!preview)
      throw new Error('Cannot publish onboarding without a preview');
    const durationSeconds = Math.max(
      0,
      Math.floor((now.getTime() - startedAt.getTime()) / 1000),
    );
    const status = await this.repo.publishBaseline(
      {
        session: next,
        cutoverMonth: `${todayInArgentina(now).month}-01`,
        totals: preview.totals,
        fxUsdArs: preview.fxUsdArs,
        durationSeconds,
        finalReply: replies.join('\n\n'),
      },
      messageId,
    );
    if (status === 'published')
      this.captureEvents(result, { duration_seconds: durationSeconds });
    return status;
  }

  private async deliver(
    userId: string,
    post: Post,
    at?: Date,
    pending?: Awaited<ReturnType<OnboardingRepository['pendingOutbox']>>,
  ) {
    for (const item of pending ?? (await this.repo.pendingOutbox(userId))) {
      try {
        await post(item.text);
      } catch {
        this.logger.warn(`Onboarding delivery failed for ${userId}`);
        return;
      }
      await this.repo.markDelivered(userId, [item.id], at ?? new Date());
    }
  }

  private inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.turns.get(userId);
    const next = previous
      ? previous.catch(() => {}).then(work)
      : Promise.resolve().then(work);
    this.turns.set(userId, next);
    return next.finally(() => {
      if (this.turns.get(userId) === next) this.turns.delete(userId);
    });
  }

  private captureEvents(
    result: MachineResult,
    baselineProps?: Record<string, unknown>,
  ) {
    for (const event of result.events) {
      this.capture(result.session.userId, event.name, result.session.stage, {
        ...event.props,
        ...(event.name === 'punto_de_partida_confirmado'
          ? baselineProps
          : undefined),
      });
    }
  }

  private capture(
    userId: string,
    event: OnboardingEvent,
    stage?: number,
    props?: Record<string, unknown>,
  ) {
    getPostHog().capture({
      distinctId: userId,
      event,
      properties: {
        channel: this.config.get<Env['CHAT_CHANNEL']>('CHAT_CHANNEL'),
        stage,
        ...props,
      },
    });
  }
}
