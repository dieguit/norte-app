import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPostHog } from '../analytics/posthog';
import { createOnboardingExtractor } from './extractor';
import type { OnboardingRepository } from './onboarding.repository';
import { OnboardingService } from './onboarding.service';
import type {
  CapacityTotals,
  MachineResult,
  SessionState,
} from './onboarding.types';
import * as machine from './onboarding.machine';

vi.mock('./onboarding.machine', async (load) => ({
  ...(await load<typeof machine>()),
  start: vi.fn((session: SessionState) => ({
    session,
    replies: ['Hola'],
    events: [],
    outcome: 'handled',
  })),
  step: vi.fn((session: SessionState) => ({
    session: { ...session, stage: session.stage + 1 },
    replies: ['Siguiente'],
    events: [],
    outcome: 'handled',
  })),
}));
vi.mock('./extractor', () => ({
  createOnboardingExtractor: vi.fn(() => ({})),
}));

const user = 'user_1';
const inbound = { id: 'm1', text: 'Sí', attachments: [] };
const totals: CapacityTotals = {
  income: '1000.00',
  essential: '500.00',
  reducibleMax: '200.00',
  treatMax: '50.00',
  capacity: '250.00',
  pendingCategoryKeys: [],
};
const now = new Date('2026-12-01T02:00:00Z');

function fixture(initial: SessionState | null = null) {
  let current = initial;
  let pending: Awaited<ReturnType<OnboardingRepository['pendingOutbox']>> = [];
  const processed = new Set<string>();
  const hasBaseline = vi.fn().mockResolvedValue(false);
  const repo = {
    getSession: vi.fn(() => Promise.resolve(current)),
    createSession: vi.fn((session: SessionState) =>
      Promise.resolve((current ??= session)),
    ),
    hasBaseline,
    saveSession: vi.fn<OnboardingRepository['saveSession']>(
      (expected, next, options) => {
        if (!current || expected !== current.revision)
          return Promise.resolve(false);
        current = { ...next, revision: expected + 1 };
        pending.push(...options.outbox);
        options.processedIds.forEach((id) => processed.add(id));
        return Promise.resolve(true);
      },
    ),
    isProcessed: vi.fn((_user: string, id: string) =>
      Promise.resolve(processed.has(id)),
    ),
    pendingOutbox: vi.fn(() => Promise.resolve([...pending])),
    markDelivered: vi.fn((_user: string, ids: string[]) => {
      pending = pending.filter(({ id }) => !ids.includes(id));
      return Promise.resolve();
    }),
    publishBaseline: vi.fn<OnboardingRepository['publishBaseline']>((p, id) => {
      if (id) processed.add(id);
      current = { ...p.session, status: 'completed' };
      pending.push({ id: 'final', text: p.finalReply });
      hasBaseline.mockResolvedValue(true);
      return Promise.resolve('published');
    }),
    publishCards: vi
      .fn<OnboardingRepository['publishCards']>()
      .mockResolvedValue(true),
  };
  const config = {
    OPENAI_API_KEY: 'test',
    LLM_MODEL: 'openai-gpt-6.1-terra',
    WEB_APP_URL: 'https://app.example.test/',
    API_PUBLIC_URL: 'https://api.example.test/',
    PLAYLIST_URL: 'https://playlist.example.test/',
  };
  const service = new OnboardingService(
    repo as never,
    { get: (key: keyof typeof config) => config[key] } as never,
  );
  return { service, repo, post: vi.fn().mockResolvedValue(undefined) };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('OnboardingService', () => {
  it('lazily creates and opens a session and passes the playlist URL into the machine', async () => {
    const { service, repo, post } = fixture();
    expect(await service.handle(user, [inbound], post)).toEqual({
      consumed: [inbound.id],
    });
    expect(repo.createSession).toHaveBeenCalledOnce();
    expect(createOnboardingExtractor).toHaveBeenCalledWith({
      model: { id: 'openai/gpt-6-luna', apiKey: 'test' },
      providerOptions: {
        openai: {
          reasoningEffort: 'low',
          promptCacheKey: 'onboarding-extractor',
        },
      },
    });
    const session = await repo.getSession();
    expect(machine.start).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        playlistUrl: `https://api.example.test/r/playlist/${session?.playlistToken}`,
      }),
    );
    expect(post.mock.calls).toEqual([['Hola'], ['Siguiente']]);
  });

  it('consumes a failed message without applying partial machine state', async () => {
    const initial = {
      ...machine.newSession(user, now, {}),
      revision: 3,
      stage: 2,
      step: 'income',
    };
    const { service, repo, post } = fixture(initial);
    vi.mocked(machine.step).mockRejectedValueOnce(
      new Error('Structured output validation failed'),
    );
    expect(await service.handle(user, [inbound], post)).toEqual({
      consumed: [inbound.id],
    });
    expect(await repo.getSession()).toMatchObject({
      revision: 4,
      stage: 2,
      step: 'income',
    });
    expect(repo.saveSession).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ stage: 2, step: 'income' }),
      expect.objectContaining({ processedIds: [inbound.id] }),
    );
    expect(post).toHaveBeenLastCalledWith(
      expect.stringContaining('Uy, no te entendí bien'),
    );
    expect(post).toHaveBeenLastCalledWith(
      expect.stringContaining('Contame tu ingreso principal'),
    );
  });

  it('uses a technical reply for extractor transport errors but consumes the message', async () => {
    const initial = {
      ...machine.newSession(user, now, {}),
      revision: 1,
      stage: 2,
      step: 'income',
    };
    const { service, post } = fixture(initial);
    vi.mocked(machine.step).mockRejectedValueOnce(
      new Error('OpenAI request failed with status 503'),
    );
    expect(await service.handle(user, [inbound], post)).toEqual({
      consumed: [inbound.id],
    });
    expect(post).toHaveBeenLastCalledWith(
      'Tuve un problema técnico, probá de nuevo en un ratito.',
    );
  });

  it('opens once even when link start is retried', async () => {
    const { service, post } = fixture();
    await service.start(user, { name: 'Ana' }, post);
    await service.start(user, { name: 'Ana' }, post);
    expect(machine.start).toHaveBeenCalledOnce();
    expect(post.mock.calls).toEqual([['Hola']]);
  });

  it('ignores IDs already processed in this or an earlier batch', async () => {
    const { service, post } = fixture();
    await service.handle(user, [inbound, inbound], post);
    await service.handle(user, [inbound], post);
    expect(machine.step).toHaveBeenCalledOnce();
    expect(post.mock.calls).toEqual([['Hola'], ['Siguiente']]);
  });

  it('preserves an unrelated cards-offer reply for agent dispatch after redelivery', async () => {
    const initial: SessionState = {
      ...machine.newSession(user, now, {}),
      revision: 2,
      path: 'basic',
      status: 'completed',
      cardsOffer: 'sent',
    };
    const { service, repo, post } = fixture(initial);
    repo.hasBaseline.mockResolvedValue(true);
    vi.mocked(machine.step).mockResolvedValueOnce({
      session: { ...initial, cardsOffer: 'declined' },
      replies: [],
      events: [],
      outcome: 'pass',
    });
    expect(await service.route(user)).toBe('onboarding');
    expect(await service.handle(user, [inbound], post)).toEqual({
      consumed: [],
    });
    const agent = vi.fn();
    const redelivered = { ...inbound };
    if (
      (await service.route(user)) === 'agent' &&
      !(await service.isProcessed(user, redelivered.id))
    ) {
      agent(redelivered);
    }
    expect(agent).toHaveBeenCalledExactlyOnceWith(redelivered);
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps an accepted cards follow-up on the onboarding route through publish', async () => {
    const initial: SessionState = {
      ...machine.newSession(user, now, {}),
      revision: 2,
      path: 'basic',
      status: 'completed',
      cardsOffer: 'sent',
    };
    const active: SessionState = {
      ...initial,
      mode: 'cards_followup',
      status: 'active',
      cardsOffer: 'accepted',
    };
    const { service, repo, post } = fixture(initial);
    repo.hasBaseline.mockResolvedValue(true);
    vi.mocked(machine.step)
      .mockResolvedValueOnce({
        session: active,
        events: [],
        replies: [],
        outcome: 'handled',
      })
      .mockResolvedValueOnce({
        session: active,
        events: [],
        replies: ['Listo'],
        outcome: 'handled',
        publish: 'cards',
      });
    expect(await service.route(user)).toBe('onboarding');
    await service.handle(user, [{ ...inbound, text: '1' }], post);
    expect(await service.route(user)).toBe('onboarding');
    await service.handle(user, [{ ...inbound, id: 'm2' }], post);
    expect(repo.publishCards).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'cards_followup', status: 'active' }),
      'Listo',
      'm2',
    );
  });

  it('reloads and retries a revision conflict, clearing the nudge only on save', async () => {
    const initial = {
      ...machine.newSession(user, now, {}),
      revision: 1,
      nudgeCount: 1,
    };
    const { service, repo, post } = fixture(initial);
    const capture = vi.spyOn(getPostHog(), 'capture');
    const save = repo.saveSession.getMockImplementation()!;
    repo.saveSession.mockImplementationOnce(async () => {
      await save(
        initial.revision,
        { ...initial, stage: 2 },
        { outbox: [], processedIds: [] },
      );
      return false;
    });
    await service.handle(user, [inbound], post);
    expect(machine.step).toHaveBeenCalledTimes(2);
    expect(machine.step).toHaveBeenNthCalledWith(
      1,
      initial,
      inbound,
      expect.anything(),
    );
    expect(machine.step).toHaveBeenLastCalledWith(
      expect.objectContaining({ revision: 2, stage: 2, nudgeCount: 1 }),
      inbound,
      expect.anything(),
    );
    expect(repo.saveSession).toHaveBeenLastCalledWith(
      2,
      expect.objectContaining({
        stage: 3,
        nudgeCount: 0,
        lastInboundAt: expect.any(Date) as unknown,
      }),
      expect.objectContaining({ processedIds: ['m1'] }),
    );
    expect(post.mock.calls).toEqual([['Siguiente']]);
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: user,
        event: 'onboarding_retomado',
      }),
    );
  });

  it('publishes the pinned preview and enqueues the dashboard reply in the transaction', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const initial = {
      ...machine.newSession(user, new Date(now.getTime() - 5000), {}),
      revision: 7,
    };
    initial.draft.preview = { revision: 7, totals, fxUsdArs: '1000.00' };
    vi.mocked(machine.step).mockResolvedValueOnce({
      session: initial,
      replies: ['Abrí {{DASHBOARD_URL}}'],
      events: [],
      outcome: 'handled',
      publish: 'baseline',
    } satisfies MachineResult);
    const { service, repo, post } = fixture(initial);
    expect(
      await service.handle(user, [inbound, { ...inbound, id: 'next' }], post),
    ).toEqual({ consumed: ['m1'] });
    expect(repo.publishBaseline).toHaveBeenCalledWith(
      expect.objectContaining({
        cutoverMonth: '2026-11-01',
        durationSeconds: 5,
        totals,
        fxUsdArs: '1000.00',
        finalReply: 'Abrí https://app.example.test/app',
      }),
      'm1',
    );
    expect(repo.saveSession).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith('Abrí https://app.example.test/app');
    expect(await service.route(user)).toBe('agent');
    expect(await service.isProcessed(user, inbound.id)).toBe(true);
    expect(machine.step).toHaveBeenCalledOnce();
  });

  it('preserves failed deliveries and retries them in order without replaying the message', async () => {
    const { service, repo, post } = fixture();
    post.mockRejectedValueOnce(new Error('offline'));
    await service.handle(user, [inbound], post);
    expect(repo.markDelivered).not.toHaveBeenCalled();
    await service.handle(user, [inbound], post);
    expect(machine.step).toHaveBeenCalledOnce();
    expect(post.mock.calls).toEqual([['Hola'], ['Hola'], ['Siguiente']]);
    expect(await repo.pendingOutbox()).toEqual([]);
  });
});
