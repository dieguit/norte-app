import { randomUUID } from 'node:crypto';
import type {
  InboundMessage,
  MachineResult,
  SessionState,
} from './onboarding.types';
import { normalizeOption } from './options';
import { renderStep } from './stages';
import {
  cardsDeclined,
  cardsOffer,
  idleReminder,
  retryReminder,
  stageSummaries,
} from './stages/copy';
import { isReplayable } from './stages/copy';
import { onCommonInput } from './stages/confirm-correct';
import type { MachineDeps, StageContext } from './stages/shared';
import { createStageRuntime } from './stages/shared';
import * as stage0Path from './stages/stage0-path';
import * as stage1Name from './stages/stage1-name';
import * as stage2Income from './stages/stage2-income';
import * as stage3Categories from './stages/stage3-categories';
import * as stage4Details from './stages/stage4-details';
import * as stage5CardsLoans from './stages/stage5-cards-loans';
import * as stage6Close from './stages/stage6-close';

export type { MachineDeps } from './stages/shared';

const prompt = renderStep;
const clone = (session: SessionState) => structuredClone(session);
const handlers = [
  stage0Path.onPathInput,
  stage1Name.onNameInput,
  stage2Income.onIncomeInput,
  stage3Categories.onCategoriesInput,
  stage4Details.onDetailsInput,
  stage5CardsLoans.onCardsAndLoansInput,
  stage6Close.onCloseInput,
];

function createResult(
  session: SessionState,
  replies: string[] = [],
  extra: Partial<MachineResult> = {},
): MachineResult {
  return { session, replies, events: [], outcome: 'handled', ...extra };
}

function rememberReplies(result: MachineResult): MachineResult {
  if (!result.replies.length) return result;
  const { session, replies } = result;
  return {
    ...result,
    session: {
      ...session,
      draft: { ...session.draft, lastReplies: replies.filter(isReplayable) },
    },
  };
}

export function newSession(
  userId: string,
  now: Date,
  opts: { name?: string },
): SessionState {
  return {
    userId,
    revision: 0,
    path: null,
    stage: 0,
    step: 'choose_path',
    mode: 'initial',
    status: 'active',
    draft: {
      ...(opts.name ? { name: opts.name } : {}),
      confirmedStages: [],
      incomes: [],
      categories: [],
      details: [],
      cards: [],
      commitments: [],
      matches: [],
      loans: [],
    },
    startedAt: now,
    completedAt: null,
    lastInboundAt: null,
    lastPromptAt: null,
    nudgeCount: 0,
    cardsOffer: 'none',
    cardsOfferSentAt: null,
    playlistToken: randomUUID(),
  };
}

export function start(
  session: SessionState,
  deps: MachineDeps,
): Promise<MachineResult> {
  void deps;
  return Promise.resolve(
    rememberReplies({
      ...createResult(session, [prompt(session)]),
      events: [{ name: 'invitacion_enviada' }],
    }),
  );
}

export function resumePrompt(session: SessionState): string[] {
  if (session.cardsOffer === 'sent') return [cardsOffer];
  return session.draft.lastReplies ?? [prompt(session)];
}

export function cronText(
  kind: 'idle' | 'retry' | 'cards_offer',
  session: SessionState,
): string {
  void session;
  if (kind === 'idle') return idleReminder;
  if (kind === 'retry') return retryReminder;
  return cardsOffer;
}

export function openCardsFollowup(
  session: SessionState,
  deps: MachineDeps,
): Promise<MachineResult> {
  void deps;
  const next = clone(session);
  next.mode = 'cards_followup';
  next.status = 'active';
  next.stage = 5;
  next.step = 'card';
  next.cardsOffer = 'accepted';
  return Promise.resolve(rememberReplies(createResult(next, [prompt(next)])));
}

function contextFor(
  session: SessionState,
  next: SessionState,
  msg: InboundMessage,
  input: string,
  deps: MachineDeps,
): StageContext {
  return {
    session,
    next,
    msg,
    input,
    deps,
    stagePrompt: prompt,
    ...createStageRuntime(prompt),
  };
}

async function cardsOfferReply(
  session: SessionState,
  input: string,
  deps: MachineDeps,
): Promise<MachineResult | undefined> {
  if (session.mode === 'cards_followup' || session.cardsOffer !== 'sent')
    return undefined;
  const { choice } = createStageRuntime(prompt);
  const selected = await choice(input, ['Ahora', 'Más tarde'], deps.extractor);
  if (selected === 0 || normalizeOption(input) === 'ahora')
    return openCardsFollowup(session, deps);
  if (selected === 1 || normalizeOption(input) === 'mas tarde') {
    const next = clone(session);
    next.cardsOffer = 'declined';
    return createResult(next, [cardsDeclined]);
  }
  return createResult(session, [], { outcome: 'pass' });
}

export async function step(
  session: SessionState,
  msg: InboundMessage,
  deps: MachineDeps,
): Promise<MachineResult> {
  const input = msg.text.trim();
  if (shouldRepeat(session, msg, input))
    return createResult(session, resumePrompt(session));
  const offer = await cardsOfferReply(session, input, deps);
  if (offer) return offer;
  const next = clone(session);
  const context = contextFor(session, next, msg, input, deps);
  const result =
    (await onCommonInput(context)) ??
    (await handlers[next.stage]?.(context)) ??
    createResult(next, [prompt(next)]);
  if (result.session === session) return result;
  await refreshSummary(result, deps);
  return rememberReplies(result);
}

function shouldRepeat(
  session: SessionState,
  msg: InboundMessage,
  input: string,
) {
  if (input.startsWith('/')) return true;
  if (msg.attachments.length)
    return (
      session.stage !== 5 ||
      !['card', 'post_close', 'loan_plan'].includes(session.step)
    );
  return (
    session.nudgeCount > 0 && ['1', 'seguimos'].includes(normalizeOption(input))
  );
}

async function refreshSummary(
  { session, replies }: MachineResult,
  deps: MachineDeps,
) {
  if (session.step !== 'confirm_stage') return;
  const { draft, stage } = session;
  const summarize = stageSummaries[stage];
  if (!summarize || replies.at(-1) !== summarize(session)) return;
  const foreignCurrency = [
    ...draft.incomes,
    ...draft.details,
    ...draft.commitments,
  ].some((item) => item.currency === 'USD');
  if (stage !== 3 && foreignCurrency)
    draft.summaryFx = (await deps.fx.usdArs()) ?? undefined;
  replies[replies.length - 1] = summarize({
    ...session,
    lastInboundAt: deps.now,
  });
}
