import { describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../argentina-time';
import { OnboardingCron } from './onboarding.cron';
import { cronText, newSession } from './onboarding.machine';
import type { OnboardingRepository } from './onboarding.repository';
import { OnboardingService } from './onboarding.service';
import type { SessionState } from './onboarding.types';

vi.mock('./extractor', () => ({ createOnboardingExtractor: vi.fn() }));

const now = new Date('2026-12-02T00:00:00Z');
const user = 'user_1';
const before = (ms: number) => new Date(now.getTime() - ms);

function fixture(
  overrides: Partial<SessionState>,
  replies: Awaited<ReturnType<OnboardingRepository['pendingOutbox']>> = [],
) {
  let session = {
    ...newSession(user, before(2 * DAY_MS), {}),
    stage: 1,
    lastPromptAt: before(15 * 60_000),
    ...overrides,
  };
  let pending = replies;
  const repo = {
    cronCandidates: vi.fn(() => Promise.resolve([session])),
    pendingOutbox: vi.fn(() => Promise.resolve(pending)),
    getSession: vi.fn(() => Promise.resolve(session)),
    saveSession: vi.fn<OnboardingRepository['saveSession']>(
      (revision, next, options) => {
        session = { ...next, revision: revision + 1 };
        pending = [...pending, ...options.outbox];
        return Promise.resolve(true);
      },
    ),
    markDelivered: vi.fn((_user: string, ids: string[], at: Date) => {
      pending = pending.filter(({ id }) => !ids.includes(id));
      session.lastPromptAt = at;
      return Promise.resolve();
    }),
  };
  const service = new OnboardingService(
    repo as never,
    { get: vi.fn() } as never,
  );
  const send = vi.fn().mockResolvedValue(undefined);
  return { service, repo, send, session };
}

describe('onboarding cron', () => {
  it('claims one idle nudge at 15 minutes', async () => {
    const { service, repo, send, session } = fixture({});
    await service.runCron(now, send);
    await service.runCron(now, send);
    expect(repo.saveSession).toHaveBeenCalledWith(
      session.revision,
      expect.objectContaining({ nudgeCount: 1 }),
      expect.anything(),
    );
    expect(send.mock.calls).toEqual([[user, cronText('idle', session)]]);
  });

  it.each([{ stage: 0 }, { lastInboundAt: before(60_000) }])(
    'skips the idle timer for %j',
    async (state) => {
      const { service, send } = fixture(state);
      await service.runCron(now, send);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([
    { stage: 0, nudgeCount: 0 },
    { stage: 1, nudgeCount: 1 },
  ])('retries once after 24 hours for %j', async (state) => {
    const { service, repo, send, session } = fixture({
      ...state,
      lastPromptAt: before(DAY_MS),
    });
    await service.runCron(now, send);
    await service.runCron(new Date(now.getTime() + DAY_MS), send);
    expect(repo.saveSession).toHaveBeenCalledWith(
      session.revision,
      expect.objectContaining({ nudgeCount: 2 }),
      expect.anything(),
    );
    expect(send.mock.calls).toEqual([[user, cronText('retry', session)]]);
  });

  it('offers cards once 24 hours after basic completion', async () => {
    const { service, repo, send, session } = fixture({
      status: 'completed',
      path: 'basic',
      completedAt: before(DAY_MS),
    });
    await service.runCron(now, send);
    await service.runCron(now, send);
    expect(repo.saveSession).toHaveBeenCalledWith(
      session.revision,
      expect.objectContaining({ cardsOffer: 'sent', cardsOfferSentAt: now }),
      expect.anything(),
    );
    expect(send.mock.calls).toEqual([[user, cronText('cards_offer', session)]]);
  });

  it('retries pending outbox without creating a timer prompt', async () => {
    const { service, repo, send } = fixture({}, [
      { id: 'queued', text: 'Pendiente' },
    ]);
    await service.runCron(now, send);
    expect(repo.saveSession).not.toHaveBeenCalled();
    expect(send.mock.calls).toEqual([[user, 'Pendiente']]);
    expect(repo.markDelivered).toHaveBeenCalledWith(user, ['queued'], now);
  });

  it('does not deliver a timer when the claim loses its revision', async () => {
    const { service, repo, send } = fixture({});
    repo.saveSession.mockResolvedValueOnce(false);
    await service.runCron(now, send);
    expect(send).not.toHaveBeenCalled();
  });

  it('opens the linked adapter DM and sends text', async () => {
    const adapter = {
      openDM: vi.fn().mockResolvedValue('thread'),
      postMessage: vi.fn(),
    };
    const links = { findJidByUser: vi.fn().mockResolvedValue('jid') };
    const service = {
      runCron: vi.fn(
        async (
          _now: Date,
          send: (userId: string, text: string) => Promise<void>,
        ) => send(user, 'Hola'),
      ),
    };
    await new OnboardingCron(
      { key: 'telegram', adapter } as never,
      links as never,
      service as never,
    ).tick();
    expect(links.findJidByUser).toHaveBeenCalledWith(user);
    expect(adapter.openDM).toHaveBeenCalledWith('jid');
    expect(adapter.postMessage).toHaveBeenCalledWith('thread', 'Hola');
  });
});
