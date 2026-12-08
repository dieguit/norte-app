import type { SessionState } from '../onboarding.types';

export function renderStage2(session: SessionState): string {
  if (session.step === 'income_confirm_amount') {
    const question = session.draft.scratch?.incomeConfirmation as
      { question?: string } | undefined;
    return confirmAmountPrompt(
      question?.question ?? clarification.confirmAmount,
    );
  }
  if (session.step === 'income') return incomeIntro;
  if (session.step === 'income_received') return incomeReceived;
  if (session.step === 'income_months') return clarification.incomeMonths;
  if (session.step === 'income_more') return incomeMore;
  return clarification.otherIncome;
}

import { randomUUID } from 'node:crypto';
import type { DraftIncome } from '../onboarding.types';
import type { Extracted } from '../extractor';
import { normalizeOption } from '../options';
import type { StageContext } from './shared';
import {
  amountConfirmation,
  clarification,
  confirmAmountPrompt,
  incomeIntro,
  incomeMore,
  incomeReceived,
  namedIncomeReceived,
} from './copy';

function saveIncomes(ctx: StageContext, incomes: DraftIncome[]) {
  const { next, result, scratch, summaries } = ctx;
  if (!incomes.length) {
    next.step = 'income';
    return result(next, [clarification.incomeFrequency]);
  }
  const editKey = scratch(next).editingIncomeKey;
  const edit = next.draft.incomes.find((item) => item.key === editKey);
  if (edit) {
    Object.assign(edit, {
      ...edit,
      ...incomes[0],
      key: edit.key,
      amount: String(incomes[0].amount),
      currency: incomes[0].currency ?? edit.currency,
      receivedMonth: edit.receivedMonth,
    });
    scratch(next).editingIncomeKey = undefined;
    scratch(next).pendingIncome = undefined;
    next.step = 'confirm_stage';
    return result(next, [summaries[2](next)]);
  }
  return appendIncomes(ctx, incomes);
}

function appendIncomes(ctx: StageContext, incomes: DraftIncome[]) {
  const { next, result, scratch } = ctx;
  const start = next.draft.incomes.length;
  for (const item of incomes)
    next.draft.incomes.push({
      ...item,
      key: randomUUID(),
      label: item.label ?? 'Ingreso',
      amount: String(item.amount),
      currency: item.currency ?? 'ARS',
      isFixed: item.isFixed ?? true,
      frequency: item.frequency ?? 'monthly',
    });
  const firstMonthly = nextMonthlyIncome(next.draft.incomes, start);
  if (firstMonthly < 0) {
    next.step = 'income_more';
    return result(next, [ctx.stagePrompt(next)]);
  }
  scratch(next).incomeReceivedIndex = firstMonthly;
  next.step = 'income_received';
  return result(next, [
    firstMonthly === start
      ? incomeReceived
      : namedIncomeReceived(next.draft.incomes[firstMonthly].label),
  ]);
}

// "¿Ya cobraste este mes?" only makes sense for monthly incomes; aguinaldo/bonos have their own months.
function nextMonthlyIncome(incomes: DraftIncome[], from: number) {
  return incomes.findIndex(
    (income, index) => index >= from && income.frequency === 'monthly',
  );
}

function pendingIncomes(ctx: StageContext): DraftIncome[] {
  const pending = ctx.scratch(ctx.next).pendingIncome;
  return Array.isArray(pending)
    ? (pending.filter(
        (item) => !!item && typeof item === 'object',
      ) as DraftIncome[])
    : [];
}

export function hasMissingIncomeMonths(income: DraftIncome) {
  return (
    income.frequency !== undefined &&
    income.frequency !== 'monthly' &&
    !income.expectedMonths?.length
  );
}

function continuePending(
  ctx: StageContext,
  confirmation?: Extracted['confirmAmount'],
) {
  const { next, result, scratch, stagePrompt } = ctx;
  const incomes = pendingIncomes(ctx);
  const missingAmount = incomes.findIndex((income) => !income.amount);
  if (missingAmount >= 0) {
    scratch(next).pendingIncomeIndex = missingAmount;
    next.step = 'income';
    return result(next, [clarification.incomeAmount]);
  }
  if (incomes.some(hasMissingIncomeMonths)) {
    next.step = 'income_months';
    return result(next, [stagePrompt(next)]);
  }
  if (!incomes.length) {
    next.step = 'income';
    return result(next, [clarification.incomeFrequency]);
  }
  if (confirmation) {
    scratch(next).incomeConfirmation = confirmation;
    next.step = 'income_confirm_amount';
    return result(next, [confirmAmountPrompt(confirmation.question)]);
  }
  return saveIncomes(ctx, incomes);
}

function validIncomeIndex(index: number, length: number) {
  return Number.isInteger(index) && index >= 0 && index < length;
}

function parsedIncomes(x: Extracted): DraftIncome[] {
  if (Array.isArray(x.incomes) && x.incomes.length)
    return x.incomes as DraftIncome[];
  return typeof x.amount === 'string' ||
    typeof x.amount === 'number' ||
    typeof x.label === 'string'
    ? [x as unknown as DraftIncome]
    : [];
}

function queueIncome(ctx: StageContext, x: Extracted) {
  const { next, scratch } = ctx;
  const pending = pendingIncomes(ctx);
  if (pending.length && next.step === 'income') {
    const index = Number(scratch(next).pendingIncomeIndex ?? 0);
    if (!validIncomeIndex(index, pending.length)) {
      scratch(next).pendingIncomeIndex = 0;
      next.step = 'income';
      return;
    }
    const update = (
      Array.isArray(x.incomes) && x.incomes.length ? x.incomes[0] : x
    ) as Partial<DraftIncome>;
    pending[index] = { ...pending[index], ...update };
    scratch(next).pendingIncome = pending;
  } else {
    scratch(next).pendingIncome = parsedIncomes(x);
    scratch(next).pendingIncomeIndex = 0;
  }
}

async function handleIncome(ctx: StageContext) {
  const { session, next, input, deps, result, offTopic } = ctx;
  if (next.step !== 'income' && next.step !== 'income_more_item') return;
  const x = await deps.extractor.parseIncome(input);
  if (x.offTopic) return result(session, offTopic(session));
  queueIncome(ctx, x);
  return continuePending(ctx, x.confirmAmount);
}

async function handleIncomeConfirmAmount(ctx: StageContext) {
  const { session, next, result, scratch, offTopic } = ctx;
  if (next.step === 'income_confirm_amount') {
    const selected = await amountConfirmation(ctx);
    if (selected === undefined) return result(session, offTopic(session));
    if (selected === 1) {
      next.step = 'income';
      return result(next, [clarification.correctAmount]);
    }
    scratch(next).incomeConfirmation = undefined;
    return continuePending(ctx);
  }
}

function parseIncomeMonths(input: string, now: Date) {
  const monthNames = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  const answer = normalizeOption(input);
  const explicitYear = answer.match(/\b(20\d{2})\b/)?.[1];
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  return monthNames.flatMap((name, index) => {
    if (!answer.includes(name)) return [];
    const month = index + 1;
    const year = explicitYear
      ? Number(explicitYear)
      : month <= currentMonth
        ? currentYear + 1
        : currentYear;
    return [`${year}-${String(month).padStart(2, '0')}-01`];
  });
}

function handleIncomeMonths(ctx: StageContext) {
  const { session, next, input, deps, result, scratch, offTopic } = ctx;
  if (next.step === 'income_months') {
    const months = parseIncomeMonths(input, deps.now);
    if (!months.length) return result(session, offTopic(session));
    const pending = pendingIncomes(ctx);
    const correctionKey = scratch(next).correctionIncomeKey;
    if (typeof correctionKey === 'string') {
      const income = next.draft.incomes.find(
        (item) => item.key === correctionKey,
      );
      if (!income) return result(next, [clarification.incomeNotFound]);
      income.expectedMonths = months;
      scratch(next).correctionIncomeKey = undefined;
      scratch(next).pendingIncome = undefined;
      next.step = 'confirm_stage';
      return result(next, [ctx.summaries[2](next)]);
    }
    const index = Number(scratch(next).pendingIncomeIndex ?? 0);
    if (!validIncomeIndex(index, pending.length))
      return result(next, [clarification.pendingIncomeNotFound]);
    const income = pending[index];
    pending[index] = { ...income, expectedMonths: months };
    scratch(next).pendingIncome = pending;
    const nextMissing = pending.findIndex(hasMissingIncomeMonths);
    if (nextMissing >= 0) scratch(next).pendingIncomeIndex = nextMissing;
    return continuePending(ctx);
  }
}

async function handleIncomeReceived(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    result,
    scratch,
    stagePrompt,
    offTopic,
    choice,
  } = ctx;
  if (next.step === 'income_received') {
    const index = await choice(input, ['Sí', 'Todavía no'], deps.extractor);
    if (index === undefined) return result(session, offTopic(session));
    const incomeIndex = Number(
      scratch(next).incomeReceivedIndex ?? next.draft.incomes.length - 1,
    );
    if (
      !Number.isInteger(incomeIndex) ||
      incomeIndex < 0 ||
      incomeIndex >= next.draft.incomes.length
    ) {
      next.step = 'income';
      return result(next, [clarification.incomeFrequency]);
    }
    if (index === 0)
      next.draft.incomes[incomeIndex].receivedMonth =
        deps.now.toISOString().slice(0, 7) + '-01';
    const following = nextMonthlyIncome(next.draft.incomes, incomeIndex + 1);
    if (following >= 0) {
      scratch(next).incomeReceivedIndex = following;
      return result(next, [
        namedIncomeReceived(next.draft.incomes[following].label),
      ]);
    }
    next.step = 'income_more';
    return result(next, [stagePrompt(next)]);
  }
}

async function handleIncomeMore(ctx: StageContext) {
  const { session, next, input, deps, result, offTopic, choice, summaries } =
    ctx;
  if (next.step === 'income_more') {
    const index = await choice(
      input,
      ['No, es el único', 'Sí, sumar otro'],
      deps.extractor,
    );
    if (index === undefined) return result(session, offTopic(session));
    if (index === 1) {
      next.step = 'income_more_item';
      return result(next, [ctx.stagePrompt(next)]);
    }
    next.step = 'confirm_stage';
    return result(next, [summaries[2](next)]);
  }
}

export function onIncomeInput(ctx: StageContext) {
  if (ctx.next.stage !== 2) return undefined;
  if (ctx.next.step === 'income' || ctx.next.step === 'income_more_item')
    return handleIncome(ctx);
  if (ctx.next.step === 'income_confirm_amount')
    return handleIncomeConfirmAmount(ctx);
  if (ctx.next.step === 'income_months') return handleIncomeMonths(ctx);
  if (ctx.next.step === 'income_received') return handleIncomeReceived(ctx);
  if (ctx.next.step === 'income_more') return handleIncomeMore(ctx);
  return undefined;
}
