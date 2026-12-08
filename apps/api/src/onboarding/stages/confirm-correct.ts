import type { SessionState } from '../onboarding.types';
import { randomUUID } from 'node:crypto';
import type { MachineResult } from '../onboarding.types';
import { correctionEdits } from '../extractor';
import type { StageContext } from './shared';
import { hasMissingIncomeMonths } from './stage2-income';
import {
  cardsLoaded,
  categoriesIntro,
  clarification,
  confirmOptions,
  correctedIncomeMonths,
  detailsIntro,
} from './copy';

function startClose(ctx: StageContext, events: MachineResult['events']) {
  ctx.scratch(ctx.next).returnToStage6 = false;
  ctx.next.stage = 6;
  ctx.next.step = 'missing_check';
  return ctx.result(
    ctx.next,
    [ctx.stagePrompt(ctx.next)],
    [...events, ctx.event('etapa_iniciada', { stage: 6 })],
  );
}

function transitionConfirmedStage(
  ctx: StageContext,
  events: MachineResult['events'],
) {
  const { next } = ctx;
  if (ctx.scratch(next).returnToStage6) return startClose(ctx, events);
  if (next.stage === 2) {
    next.stage = 3;
    next.step = 'round1';
    return ctx.result(
      next,
      [categoriesIntro, ctx.stagePrompt(next)],
      [...events, ctx.event('etapa_iniciada', { stage: 3 })],
    );
  }
  if (next.stage === 3) {
    next.stage = 4;
    next.step = next.draft.categories.length ? 'detail' : 'confirm_stage';
    ctx.scratch(next).detailIndex = 0;
    return ctx.result(
      next,
      [detailsIntro, ctx.stagePrompt(next)],
      [...events, ctx.event('etapa_iniciada', { stage: 4 })],
    );
  }
  if (next.stage === 4 && next.path === 'full') {
    next.stage = 5;
    next.step = 'card';
    return ctx.result(
      next,
      [ctx.stagePrompt(next)],
      [...events, ctx.event('etapa_iniciada', { stage: 5 })],
    );
  }
  if (next.stage === 5 && next.mode === 'cards_followup') {
    next.status = 'completed';
    next.completedAt = ctx.deps.now;
    return ctx.result(next, [cardsLoaded], events, { publish: 'cards' });
  }
  return startClose(ctx, events);
}

async function confirmStage(ctx: StageContext) {
  const { next, session, input, deps } = ctx;
  const selected = await ctx.choice(input, confirmOptions, deps.extractor);
  if (selected === 1) {
    next.step = 'correction';
    return ctx.result(next, [clarification.correction]);
  }
  if (selected !== 0) return ctx.result(session, ctx.offTopic(session));
  if (!next.draft.confirmedStages.includes(next.stage))
    next.draft.confirmedStages.push(next.stage);
  return transitionConfirmedStage(ctx, [
    ctx.event('etapa_confirmada', { stage: next.stage }),
  ]);
}

type Edit = ReturnType<typeof correctionEdits.parse>[number];
type Draft = SessionState['draft'];
const editStage = {
  income: 2,
  category: 3,
  detail: 4,
  card: 5,
  commitment: 5,
  loan: 5,
};
const editList = {
  income: 'incomes',
  category: 'categories',
  card: 'cards',
  commitment: 'commitments',
  loan: 'loans',
} as const;

function applyDetailEdit(
  draft: Draft,
  edit: Extract<Edit, { target: 'detail' }>,
) {
  const item = draft.details.find((entry) => entry.categoryKey === edit.key);
  if (!item) return false;
  const { amount, ...fields } = edit.changes;
  Object.assign(item, fields);
  if (amount !== undefined) item.occurrenceAmount = amount;
  return true;
}

function syncLoanDetail(draft: Draft, item: Draft['loans'][number]) {
  if (!item.categoryKey) return;
  const detail = draft.details.find(
    (entry) => entry.categoryKey === item.categoryKey,
  );
  if (detail) {
    detail.occurrenceAmount = item.monthlyPayment;
    detail.currency = item.currency;
    detail.frequency = 'monthly';
  }
}

function applyEdit({ next }: StageContext, edit: Edit) {
  if (next.stage !== editStage[edit.target]) return false;
  const { draft } = next;
  if (edit.target === 'detail') return applyDetailEdit(draft, edit);
  if (edit.target === 'loan') {
    const loan = draft.loans.find((entry) => entry.key === edit.key);
    if (!loan) return false;
    Object.assign(loan, edit.changes);
    syncLoanDetail(draft, loan);
    return true;
  }
  const item = draft[editList[edit.target]].find(
    (entry) => entry.key === edit.key,
  );
  if (!item) return false;
  Object.assign(item, edit.changes);
  return true;
}

function requestCorrectedIncomeMonths(ctx: StageContext) {
  const { next } = ctx;
  if (next.stage !== 2) return;
  const income = next.draft.incomes.find(hasMissingIncomeMonths);
  if (!income) return;
  ctx.scratch(next).correctionIncomeKey = income.key;
  next.step = 'income_months';
  return ctx.result(next, [correctedIncomeMonths(income.label)]);
}

function correctionSummary(ctx: StageContext, partial: boolean) {
  const { next } = ctx;
  next.step = 'confirm_stage';
  const summary = ctx.summaries[next.stage]?.(next) ?? ctx.stagePrompt(next);
  return ctx.result(
    next,
    partial ? [clarification.partialCorrection, summary] : [summary],
    [ctx.event('etapa_corregida', { stage: next.stage })],
  );
}

async function correctStage(ctx: StageContext) {
  const { next, input, deps } = ctx;
  for (const commitment of next.draft.commitments)
    commitment.key ??= randomUUID();
  const corrected = await deps.extractor.applyCorrection(input, {
    stage: next.stage,
    draft: {
      incomes: next.draft.incomes,
      categories: next.draft.categories,
      details: next.draft.details,
      cards: next.draft.cards,
      commitments: next.draft.commitments,
      loans: next.draft.loans,
    },
  });
  if (corrected.offTopic)
    return ctx.result(ctx.session, ctx.offTopic(ctx.session));
  const edits = correctionEdits.safeParse(corrected.edits);
  const applied = edits.success
    ? edits.data.reduce(
        (count, edit) => count + Number(applyEdit(ctx, edit)),
        0,
      )
    : 0;
  if (!applied) return ctx.result(next, [clarification.unmatchedCorrection]);
  const requestMonths = requestCorrectedIncomeMonths(ctx);
  if (requestMonths) return requestMonths;
  return correctionSummary(ctx, edits.success && applied < edits.data.length);
}

export async function onCommonInput(ctx: StageContext) {
  if (ctx.next.step === 'confirm_stage') return confirmStage(ctx);
  if (ctx.next.step === 'correction') return correctStage(ctx);
  return undefined;
}
