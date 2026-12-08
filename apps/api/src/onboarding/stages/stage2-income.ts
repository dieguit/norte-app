import type { SessionState } from '../onboarding.types';
import { numberedOptions } from '../options';

export function renderStage2(session: SessionState): string {
  if (session.step === 'income_confirm_amount') {
    const question = session.draft.scratch?.incomeConfirmation as
      { question?: string } | undefined;
    return `${question?.question ?? '¿Confirmás este monto?'}\n1) Sí, está bien\n2) Corregir`;
  }
  if (session.step === 'income')
    return 'Empecemos por lo que entra 💰 Contame tu ingreso principal: cuánto cobrás en mano por mes, qué día y si es fijo o cambia.';
  if (session.step === 'income_received')
    return `¿Ya cobraste este mes?\n${numberedOptions(['Sí', 'Todavía no'])}`;
  if (session.step === 'income_months')
    return '¿En qué meses cobrás ese ingreso?';
  if (session.step === 'income_more')
    return `¿Algún otro ingreso? Por ejemplo, alquiler, honorarios, changas, aguinaldo o bonos.\n${numberedOptions(['No, es el único', 'Sí, sumar otro'])}`;
  return 'Contame cuánto, cuándo y si es fijo o cambia.';
}

import { randomUUID } from 'node:crypto';
import type { DraftIncome } from '../onboarding.types';
import type { Extracted } from '../extractor';
import { normalizeOption } from '../options';
import type { StageContext } from './shared';
import { amountConfirmation, confirmAmountPrompt } from './copy';

function saveIncomes(ctx: StageContext, incomes: DraftIncome[]) {
  const { next, result, opts, scratch, summaries } = ctx;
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
  scratch(next).incomeReceivedIndex = start;
  next.step = 'income_received';
  return result(next, [
    `¿Ya cobraste este mes?\n${opts(['Sí', 'Todavía no'])}`,
  ]);
}

function pendingIncomes(ctx: StageContext): DraftIncome[] {
  const pending = ctx.scratch(ctx.next).pendingIncome;
  return Array.isArray(pending) ? (pending as DraftIncome[]) : [];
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
    return result(next, ['¿Cuánto cobrás normalmente por mes?']);
  }
  if (incomes.some(hasMissingIncomeMonths)) {
    next.step = 'income_months';
    return result(next, [stagePrompt(next)]);
  }
  if (confirmation) {
    scratch(next).incomeConfirmation = confirmation;
    next.step = 'income_confirm_amount';
    return result(next, [confirmAmountPrompt(confirmation.question)]);
  }
  return saveIncomes(ctx, incomes);
}

function queueIncome(ctx: StageContext, x: Extracted) {
  const { next, scratch } = ctx;
  const pending = pendingIncomes(ctx);
  if (pending.length && next.step === 'income') {
    const index = Number(scratch(next).pendingIncomeIndex ?? 0);
    const update = ((x.incomes as DraftIncome[] | undefined)?.[0] ??
      x) as Partial<DraftIncome>;
    pending[index] = { ...pending[index], ...update };
    scratch(next).pendingIncome = pending;
  } else {
    const parsed = (x.incomes as DraftIncome[] | undefined) ?? [
      x as unknown as DraftIncome,
    ];
    scratch(next).pendingIncome = parsed;
    scratch(next).pendingIncomeIndex = 0;
  }
}

async function handleIncome(ctx: StageContext) {
  const { session, next, input, deps, result, offTopic } = ctx;
  if (next.step !== 'income' && next.step !== 'income_more_item') return;
  const x = await deps.extractor.parseIncome(input);
  if (x.offTopic) return result(session, [offTopic(session)]);
  queueIncome(ctx, x);
  return continuePending(ctx, x.confirmAmount);
}

async function handleIncomeConfirmAmount(ctx: StageContext) {
  const { session, next, result, scratch, offTopic } = ctx;
  if (next.step === 'income_confirm_amount') {
    const selected = await amountConfirmation(ctx);
    if (selected === undefined) return result(session, [offTopic(session)]);
    if (selected === 1) {
      next.step = 'income';
      return result(next, ['Decime el monto correcto.']);
    }
    scratch(next).incomeConfirmation = undefined;
    return continuePending(ctx);
  }
}

function handleIncomeMonths(ctx: StageContext) {
  const { next, input, deps, result, scratch } = ctx;
  if (next.step === 'income_months') {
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
    const currentYear = deps.now.getUTCFullYear();
    const currentMonth = deps.now.getUTCMonth() + 1;
    const months = monthNames.flatMap((name, index) => {
      if (!answer.includes(name)) return [];
      const month = index + 1;
      const year = explicitYear
        ? Number(explicitYear)
        : month <= currentMonth
          ? currentYear + 1
          : currentYear;
      return [`${year}-${String(month).padStart(2, '0')}-01`];
    });
    if (!months.length)
      return result(next, [
        'Decime los meses, por ejemplo: junio y diciembre.',
      ]);
    const pending = pendingIncomes(ctx);
    const correctionKey = scratch(next).correctionIncomeKey;
    if (typeof correctionKey === 'string') {
      const income = next.draft.incomes.find(
        (item) => item.key === correctionKey,
      );
      if (!income) return result(next, ['No encontré el ingreso a corregir.']);
      income.expectedMonths = months;
      scratch(next).correctionIncomeKey = undefined;
      scratch(next).pendingIncome = undefined;
      next.step = 'confirm_stage';
      return result(next, [ctx.summaries[2](next)]);
    }
    const index = Number(scratch(next).pendingIncomeIndex ?? 0);
    const income = pending[index];
    if (income) pending[index] = { ...income, expectedMonths: months };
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
    opts,
    scratch,
    stagePrompt,
    offTopic,
    choice,
  } = ctx;
  if (next.step === 'income_received') {
    const index = await choice(input, ['Sí', 'Todavía no'], deps.extractor);
    if (index === undefined) return result(session, [offTopic(session)]);
    const incomeIndex = Number(
      scratch(next).incomeReceivedIndex ?? next.draft.incomes.length - 1,
    );
    if (index === 0)
      next.draft.incomes[incomeIndex].receivedMonth =
        deps.now.toISOString().slice(0, 7) + '-01';
    if (incomeIndex + 1 < next.draft.incomes.length) {
      scratch(next).incomeReceivedIndex = incomeIndex + 1;
      return result(next, [
        `¿Ya cobraste este mes por ${next.draft.incomes[incomeIndex + 1].label}?\n${opts(['Sí', 'Todavía no'])}`,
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
    if (index === undefined) return result(session, [offTopic(session)]);
    if (index === 1) {
      next.step = 'income_more_item';
      return result(next, ['Contame cuánto, cuándo y si es fijo o cambia.']);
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
