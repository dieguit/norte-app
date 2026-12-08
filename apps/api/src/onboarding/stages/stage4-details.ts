import type { SessionState } from '../onboarding.types';
import { numberedOptions } from '../options';

export function renderStage4(session: SessionState): string {
  if (session.step === 'max_other')
    return '¿Qué otro número querés poner como máximo mensual?';
  if (session.step === 'card_identity')
    return '¿Qué tarjeta usás? Decime marca y banco (por ejemplo, Visa del Galicia).';
  if (session.step === 'choose_card')
    return `¿Cuál tarjeta?\n${numberedOptions([...session.draft.cards.map((card) => `${card.brand} del ${card.bank}`), 'Otra'])}`;
  if (session.step === 'payment_method')
    return `¿Cómo pagás?\n${numberedOptions(['Efectivo', 'Transferencia', 'Débito', 'Tarjeta'])}`;
  const index = Number(session.draft.scratch?.detailIndex ?? 0);
  const category = session.draft.categories[index];
  const missing = session.draft.scratch?.missingDetail as string[] | undefined;
  const field = missing?.[0];
  const name = category?.name ?? 'esta categoría';
  if (field === 'amount') return `¿Cuánto se te va por mes en ${name}?`;
  if (field === 'paymentMethod')
    return `¿Cómo pagás ${category?.name ?? 'este gasto'}?\n${numberedOptions(['Efectivo', 'Transferencia', 'Débito', 'Tarjeta'])}`;
  if (field === 'max')
    return `¿Qué máximo mensual querés ponerle?\n${numberedOptions(['Así está bien', 'Bajar 10 %', 'Otro número'])}`;
  return category
    ? `¿Cuánto se te va por mes en ${category.name} y cómo la pagás?`
    : '¿Cuánto se te va por mes y cómo lo pagás?';
}

import BigNumber from 'bignumber.js';
import { randomUUID } from 'node:crypto';
import { normalizeOption } from '../options';
import type { StageContext } from './shared';
import { amountConfirmation, confirmAmountPrompt } from './copy';
import type { DraftCategory } from '../onboarding.types';
import type { Extracted } from '../extractor';

function categoryFor(ctx: StageContext): DraftCategory | undefined {
  const index = Number(ctx.scratch(ctx.next).detailIndex ?? 0);
  return ctx.next.draft.categories[index];
}

async function maxChoice(ctx: StageContext) {
  const {
    next,
    input,
    deps,
    result,
    stagePrompt,
    scratch,
    choice,
    offTopic,
    advanceDetail,
    session,
  } = ctx;
  const selected = await choice(
    input,
    ['Así está bien', 'Bajar 10 %', 'Otro número'],
    deps.extractor,
  );
  const detail = next.draft.details.find(
    (item) => item.categoryKey === String(scratch(next).maxCategory),
  );
  if (!detail) return result(next, [stagePrompt(next)]);
  const months = { monthly: 1, bimonthly: 2, quarterly: 3, annual: 12 };
  const monthly = new BigNumber(detail.occurrenceAmount ?? 0)
    .dividedBy(months[detail.frequency])
    .toFixed(2);
  if (selected === 0) detail.maxAmount = monthly;
  else if (selected === 1)
    detail.maxAmount = new BigNumber(monthly).times(0.9).toFixed(2);
  else if (selected === 2) {
    next.step = 'max_other';
    return result(next, [stagePrompt(next)]);
  } else return result(session, [offTopic(session)]);
  return advanceDetail(next);
}

function maxOther(ctx: StageContext) {
  const { next, input, result, stagePrompt, scratch, advanceDetail } = ctx;
  const detail = next.draft.details.find(
    (item) => item.categoryKey === String(scratch(next).maxCategory),
  );
  const raw = input.replace(/[^\d.,]/g, '').trim();
  const value = raw.includes(',')
    ? raw.replace(/\./g, '').replace(',', '.')
    : raw.replace(/\.(?=\d{3}(?:\D|$))/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(value))
    return result(next, [stagePrompt(next)]);
  if (detail) detail.maxAmount = new BigNumber(value).toFixed(2);
  return advanceDetail(next);
}

async function confirmAmount(ctx: StageContext, category: DraftCategory) {
  const { session, next, result, offTopic, scratch } = ctx;
  const selected = await amountConfirmation(ctx);
  if (selected === undefined) return result(session, [offTopic(session)]);
  if (selected === 1) {
    next.step = 'detail';
    return result(next, ['Decime el monto correcto.']);
  }
  const pending = scratch(next).confirmAmount as { value: string };
  scratch(next).confirmAmount = undefined;
  const detail = {
    ...((scratch(next).detail as object) ?? {}),
    amount: pending.value,
  } as Record<string, unknown>;
  scratch(next).detail = detail;
  return finishDetail(ctx, category, detail, false);
}

function finishDetail(
  ctx: StageContext,
  category: DraftCategory,
  detail: Record<string, unknown>,
  trackMissing: boolean,
) {
  const { next, result, stagePrompt, scratch, saveDetail } = ctx;
  if (!detail.paymentMethod) {
    next.step = 'payment_method';
    if (trackMissing) scratch(next).missingDetail = ['paymentMethod'];
    return result(next, [stagePrompt(next)]);
  }
  if (detail.paymentMethod === 'card' && !detail.cardKey) {
    next.step = next.draft.cards.length ? 'choose_card' : 'card_identity';
    return result(next, [stagePrompt(next)]);
  }
  return saveDetail(next, category, detail);
}

async function paymentMethod(ctx: StageContext, category: DraftCategory) {
  const {
    session,
    next,
    input,
    deps,
    result,
    offTopic,
    scratch,
    choice,
    opts,
    saveDetail,
  } = ctx;
  const method = await choice(
    input,
    ['Efectivo', 'Transferencia', 'Débito', 'Tarjeta'],
    deps.extractor,
  );
  if (method === undefined) return result(session, [offTopic(session)]);
  scratch(next).detail = {
    ...(scratch(next).detail as object),
    paymentMethod: ['cash', 'transfer', 'debit', 'card'][method],
  };
  if (method === 3) {
    const cards = next.draft.cards.map(
      (card) => `${card.brand} del ${card.bank}`,
    );
    if (cards.length) {
      next.step = 'choose_card';
      return result(next, [`¿Cuál tarjeta?\n${opts([...cards, 'Otra'])}`]);
    }
    next.step = 'card_identity';
    return result(next, [ctx.stagePrompt(next)]);
  }
  return saveDetail(
    next,
    category,
    scratch(next).detail as Record<string, unknown>,
  );
}

async function chooseCard(ctx: StageContext, category: DraftCategory) {
  const {
    session,
    next,
    input,
    deps,
    result,
    offTopic,
    scratch,
    choice,
    saveDetail,
  } = ctx;
  const options = [
    ...next.draft.cards.map((card) => `${card.brand} del ${card.bank}`),
    'Otra',
  ];
  const selected = await choice(input, options, deps.extractor);
  if (selected === undefined) return result(session, [offTopic(session)]);
  if (selected === options.length - 1) {
    next.step = 'card_identity';
    return result(next, ['¿Qué marca y banco?']);
  }
  scratch(next).detail = {
    ...(scratch(next).detail as object),
    cardKey: next.draft.cards[selected].key,
  };
  return saveDetail(
    next,
    category,
    scratch(next).detail as Record<string, unknown>,
  );
}

function cardIdentity(
  ctx: StageContext,
  category: DraftCategory,
  x: Extracted,
) {
  const { next, input, result, scratch, normalizeBrand, saveDetail } = ctx;
  const card = (x.card ?? {}) as { brand?: string; bank?: string };
  const brand =
    card.brand ?? input.match(/visa|master(?:card)?|amex/i)?.[0]?.toLowerCase();
  const bank =
    card.bank ??
    input.replace(/visa|master(?:card)?|amex|del|de la|del banco/gi, '').trim();
  if (!brand || !bank)
    return result(next, ['Decime la marca y el banco de la tarjeta.']);
  const existing = next.draft.cards.find(
    (item) =>
      item.brand === normalizeBrand(brand) &&
      normalizeOption(item.bank) === normalizeOption(bank),
  );
  const entry = existing ?? {
    key: randomUUID(),
    brand: normalizeBrand(brand),
    bank,
  };
  if (!existing) next.draft.cards.push(entry);
  scratch(next).detail = {
    ...(scratch(next).detail as object),
    cardKey: entry.key,
  };
  return saveDetail(
    next,
    category,
    scratch(next).detail as Record<string, unknown>,
  );
}

function saveParsedDetail(
  ctx: StageContext,
  category: DraftCategory,
  data: Record<string, unknown>,
) {
  const { next, result, stagePrompt, scratch, saveDetail } = ctx;
  const basicLoanOnly =
    next.path === 'basic' &&
    category.level === 'essential' &&
    normalizeOption(category.name).includes('cuota de un prestamo');
  if (basicLoanOnly)
    return saveDetail(next, category, {
      amount: data.amount,
      currency: data.currency,
      frequency: 'monthly',
      isFixed: true,
    });
  const amount = data.amount ?? data.occurrenceAmount;
  scratch(next).detail = {
    ...(scratch(next).detail ?? {}),
    ...data,
    ...(amount !== undefined ? { occurrenceAmount: amount } : {}),
  };
  const detail = scratch(next).detail as Record<string, unknown>;
  if (!detail.amount && !detail.occurrenceAmount) {
    scratch(next).missingDetail = ['amount'];
    return result(next, [stagePrompt(next)]);
  }
  return finishDetail(ctx, category, detail, true);
}

function askAboutUnknownDetail(ctx: StageContext) {
  const { next, result, scratch, advanceDetail } = ctx;
  if (scratch(next).unknownOnce) return advanceDetail(next);
  scratch(next).unknownOnce = true;
  return result(next, ['¿Aunque sea a ojo?']);
}

function requestDetailConfirmation(
  ctx: StageContext,
  x: Extracted,
  confirmation: NonNullable<Extracted['confirmAmount']>,
) {
  const { next, result, scratch } = ctx;
  scratch(next).detail = {
    ...(scratch(next).detail ?? {}),
    ...(x.detail ?? x),
  };
  scratch(next).confirmAmount = confirmation;
  next.step = 'confirm_amount';
  return result(next, [confirmAmountPrompt(confirmation.question)]);
}

function handleDetailExtraction(
  ctx: StageContext,
  category: DraftCategory,
  x: Extracted,
) {
  const { next, input } = ctx;
  if (x.confirmAmount)
    return requestDetailConfirmation(ctx, x, x.confirmAmount);
  if (normalizeOption(input) === 'no se' || x.unknown === true)
    return askAboutUnknownDetail(ctx);
  if (next.step === 'payment_method') return paymentMethod(ctx, category);
  if (next.step === 'choose_card') return chooseCard(ctx, category);
  if (next.step === 'card_identity') return cardIdentity(ctx, category, x);
  return saveParsedDetail(ctx, category, {
    ...x,
    ...((x.detail as object) ?? {}),
  });
}

async function parseDetail(ctx: StageContext, category: DraftCategory) {
  const { session, next, input, deps, result, offTopic } = ctx;
  const x = await deps.extractor.parseCategoryDetail(input);
  if (next.step === 'card_identity') {
    const brand = input.match(/visa|master(?:card)?|amex/i)?.[0];
    const bank = brand
      ? input
          .replace(/visa|master(?:card)?|amex|del|de la|del banco/gi, '')
          .trim()
      : '';
    if (brand && bank)
      return cardIdentity(ctx, category, {
        ...x,
        offTopic: false,
        card: { brand, bank },
      });
  }
  if (x.offTopic) return result(session, [offTopic(session)]);
  return handleDetailExtraction(ctx, category, x);
}

export function onDetailsInput(ctx: StageContext) {
  if (ctx.next.stage !== 4) return undefined;
  if (ctx.next.step === 'max') return maxChoice(ctx);
  if (ctx.next.step === 'max_other') return maxOther(ctx);
  const category = categoryFor(ctx);
  if (!category) {
    ctx.next.step = 'confirm_stage';
    return ctx.result(ctx.next, [ctx.summaries[4](ctx.next)]);
  }
  if (ctx.next.step === 'confirm_amount') return confirmAmount(ctx, category);
  return parseDetail(ctx, category);
}
