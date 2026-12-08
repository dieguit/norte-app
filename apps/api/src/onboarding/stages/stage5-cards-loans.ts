import { numberedOptions } from '../options';

export function renderStage5(session: SessionState): string {
  const staticPrompts: Record<string, string> = {
    card: 'Mandame foto o PDF del último resumen de tu tarjeta, o decime marca y banco. Si no tenés, decime “no tengo tarjetas”.',
    statement_status:
      '¿Ya pagaste el resumen o está por pagar?\n1) Ya lo pagué\n2) Está por pagar',
    post_close:
      '¿Gastaste con esta tarjeta desde el cierre hasta hoy? Mandame captura de los movimientos o decime más o menos cuánto.\n1) No\n2) Sí',
    loan: '¿Tenés algún préstamo?\n1) Sí\n2) No',
    loan_paid: '¿Ya pagaste la de este mes?\n1) Sí\n2) Todavía no',
    loan_plan:
      'Si tenés el plan de pagos, mandame una foto; si no, con esto alcanza.\n1) Adjuntar plan\n2) Seguir',
  };
  if (staticPrompts[session.step]) return staticPrompts[session.step];
  if (session.step === 'card_identity') return renderCardIdentity(session);
  if (session.step === 'match') return renderMatchPrompt(session);
  if (session.step === 'loan_data') return renderLoanPrompt(session);
  return '¿Tenés otra tarjeta o préstamo?\n1) Sí\n2) No';
}

function renderCardIdentity(session: SessionState) {
  const cards = session.draft.cards.map(
    (card) => `${card.brand} del ${card.bank}`,
  );
  return cards.length
    ? `¿De qué tarjeta es el resumen?\n${numberedOptions(cards)}`
    : 'Decime la marca y el banco de la tarjeta.';
}

function renderMatchPrompt(session: SessionState) {
  const matches = session.draft.scratch?.ambiguousMatches as
    { description: string; categoryNames: string[] }[] | undefined;
  const index = Number(session.draft.scratch?.ambiguousMatchIndex ?? 0);
  const current = matches?.[index];
  return current
    ? `¿Cuál corresponde a “${current.description}”?\n${numberedOptions([...current.categoryNames, 'Ninguno'])}`
    : '¿Tenés otra tarjeta o préstamo?\n1) Sí\n2) No';
}

function renderLoanPrompt(session: SessionState) {
  const loan = session.draft.scratch?.loan as
    | {
        monthlyPayment?: string;
        remainingInstallments?: number;
        adjusts?: string;
      }
    | undefined;
  if (!loan?.monthlyPayment) return '1) ¿Cuánto pagás de cuota por mes?';
  if (!loan.remainingInstallments)
    return '2) ¿Cuántas cuotas te faltan? (o “voy por la 12 de 36”)';
  if (!loan.adjusts)
    return '3) ¿La cuota es siempre igual o se ajusta?\n1) Siempre igual\n2) Se ajusta (UVA o tasa variable)\n3) No sé';
  return '¿Ya pagaste la de este mes?\n1) Sí\n2) Todavía no';
}

import { randomUUID } from 'node:crypto';
import { normalizeOption } from '../options';
import type { SessionState } from '../onboarding.types';
import { statementCandidates } from './card-matching';
import type { StageContext } from './shared';

type AmbiguousMatch = {
  commitmentIndex: number;
  description: string;
  categoryKeys: string[];
  categoryNames: string[];
};

type StatementResult = Awaited<
  ReturnType<StageContext['deps']['extractor']['parseCardStatement']>
>;
type Card = SessionState['draft']['cards'][number];

function cardIdentity(ctx: StageContext, x: StatementResult) {
  const brandText = ctx.input.match(/visa|master(?:card)?|amex/i)?.[0];
  const bankText = brandText
    ? ctx.input
        .replace(/visa|master(?:card)?|amex|del|de la|del banco/gi, '')
        .trim()
    : '';
  const extracted = x.card as { brand?: string; bank?: string } | undefined;
  return {
    brand: brandText ?? x.brand ?? extracted?.brand,
    bank: bankText || x.bank || extracted?.bank,
  };
}

function parsedCardIdentity(ctx: StageContext, x: StatementResult) {
  const { brand, bank } = cardIdentity(ctx, x);
  return {
    brand: typeof brand === 'string' ? brand : '',
    bank: typeof bank === 'string' ? bank : '',
  };
}

function findCard(
  ctx: StageContext,
  brand: string,
  bank: string,
): Card | undefined {
  const { next, normalizeBrand } = ctx;
  return (
    next.draft.cards.find(
      (item) =>
        item.brand === normalizeBrand(brand) &&
        normalizeOption(item.bank) === normalizeOption(bank),
    ) ?? { key: randomUUID(), brand: normalizeBrand(brand), bank }
  );
}

function resolveCard(ctx: StageContext, x: StatementResult) {
  const { next, result } = ctx;
  const { brand, bank } = parsedCardIdentity(ctx, x);
  const card = brand && bank ? findCard(ctx, brand, bank) : undefined;
  if (!card)
    return result(next, [
      'Decime la marca y el banco de la tarjeta, o mandame el resumen.',
    ]);
  if (!next.draft.cards.some((item) => item.key === card.key))
    next.draft.cards.push(card);
  return card;
}

function saveCommitments(
  ctx: StageContext,
  cardKey: string,
  x: Awaited<
    ReturnType<StageContext['deps']['extractor']['parseCardStatement']>
  >,
): AmbiguousMatch[] {
  const { next, scratch } = ctx;
  const commitments = Array.isArray(x.commitments)
    ? (x.commitments as SessionState['draft']['commitments']).filter(
        (item) =>
          !!item &&
          typeof item === 'object' &&
          typeof item.description === 'string' &&
          typeof item.amount === 'string' &&
          typeof item.dueMonth === 'string' &&
          ['statement_balance', 'installment', 'post_close'].includes(
            item.kind,
          ),
      )
    : [];
  const startAt = next.draft.commitments.length;
  next.draft.commitments.push(
    ...commitments.map((item) => ({ ...item, key: randomUUID(), cardKey })),
  );
  scratch(next).cardCommitmentStart = startAt;
  const ambiguous: AmbiguousMatch[] = [];
  for (let index = startAt; index < next.draft.commitments.length; index++) {
    const commitment = next.draft.commitments[index];
    const candidates = statementCandidates(
      commitment,
      next.draft.categories,
      next.draft.details,
    );
    if (candidates.length === 1)
      next.draft.matches.push({
        commitmentIndex: index,
        categoryKey: candidates[0].key,
        status: 'matched',
      });
    else if (candidates.length > 1)
      ambiguous.push({
        commitmentIndex: index,
        description: commitment.description,
        categoryKeys: candidates.map((item) => item.key),
        categoryNames: candidates.map((item) => item.name),
      });
  }
  return ambiguous;
}

function handleParsedCard(ctx: StageContext, x: StatementResult) {
  const { next, result, opts, scratch } = ctx;
  const card = resolveCard(ctx, x);
  if (!('key' in card)) return card;
  scratch(next).activeCardKey = card.key;
  const ambiguous = saveCommitments(ctx, card.key, x);
  if (ambiguous.length) {
    scratch(next).ambiguousMatches = ambiguous;
    scratch(next).ambiguousMatchIndex = 0;
    next.step = 'match';
    const first = ambiguous[0];
    return result(next, [
      `¿Cuál corresponde a “${first.description}”?\n${opts([...first.categoryNames, 'Ninguno'])}`,
    ]);
  }
  next.step = 'statement_status';
  return result(next, [
    '¿Ya pagaste el resumen o está por pagar?\n1) Ya lo pagué\n2) Está por pagar',
  ]);
}

async function handleCard(ctx: StageContext) {
  const { session, next, msg, input, deps, result, stagePrompt, offTopic } =
    ctx;
  if (
    /no tengo tarjetas|no tengo tarjeta/i.test(input) &&
    !msg.attachments.length
  ) {
    next.step = 'loan';
    return result(next, [stagePrompt(next)]);
  }
  const x = await deps.extractor.parseCardStatement(
    msg.attachments.length ? msg.attachments : input,
  );
  const { brand, bank } = parsedCardIdentity(ctx, x);
  if (brand && bank)
    return handleParsedCard(ctx, { ...x, brand, bank, offTopic: false });
  if (x.offTopic) return result(session, [offTopic(session)]);
  return requestStatementIdentity(ctx, x);
}

function requestStatementIdentity(ctx: StageContext, x: StatementResult) {
  const { next, msg, result, scratch, opts } = ctx;
  if (next.draft.cards.length) {
    scratch(next).pendingCardStatement = x;
    next.step = 'card_identity';
    return result(next, [
      `¿De qué tarjeta es el resumen?\n${opts(next.draft.cards.map((card) => `${card.brand} del ${card.bank}`))}`,
    ]);
  }
  if (msg.attachments.length || Array.isArray(x.commitments)) {
    scratch(next).pendingCardStatement = x;
    next.step = 'card_identity';
  }
  return result(next, [
    'Decime la marca y el banco de la tarjeta, o mandame el resumen.',
  ]);
}

async function handleCardIdentity(ctx: StageContext) {
  const { next, input, deps, result, scratch, choice, offTopic, session } = ctx;
  const pending = scratch(next).pendingCardStatement as
    StatementResult | undefined;
  const parsed = await deps.extractor.parseCardStatement(input);
  let { brand, bank } = parsedCardIdentity(ctx, parsed);
  if (!brand || !bank) {
    const cards = next.draft.cards;
    if (!cards.length)
      return result(next, [
        'Decime la marca y el banco de la tarjeta (por ejemplo, Visa del Galicia).',
      ]);
    const selected = await choice(
      input,
      cards.map((card) => `${card.brand} del ${card.bank}`),
      deps.extractor,
    );
    if (selected === undefined) return result(session, [offTopic(session)]);
    brand = cards[selected].brand;
    bank = cards[selected].bank;
  }
  scratch(next).pendingCardStatement = undefined;
  return handleParsedCard(ctx, {
    ...(pending ?? parsed),
    brand,
    bank,
    offTopic: false,
  });
}

async function handleStatementStatus(ctx: StageContext) {
  const { session, next, input, deps, result, scratch, offTopic, choice } = ctx;
  if (next.step === 'statement_status') {
    const selected = await choice(
      input,
      ['Ya lo pagué', 'Está por pagar'],
      deps.extractor,
    );
    if (selected === undefined) return result(session, [offTopic(session)]);
    const start = Number(scratch(next).cardCommitmentStart ?? 0);
    for (const commitment of next.draft.commitments.slice(start))
      commitment.paid = selected === 0;
    next.step = 'post_close';
    return result(next, [
      '¿Gastaste con esta tarjeta desde el cierre hasta hoy? Mandame captura de los movimientos o decime más o menos cuánto.\n1) No\n2) Sí',
    ]);
  }
}

function savePostClose(ctx: StageContext, x: StatementResult) {
  const { next, deps, scratch } = ctx;
  const activeCardKey = scratch(next).activeCardKey;
  const cardKey = typeof activeCardKey === 'string' ? activeCardKey : '';
  if (Array.isArray(x.commitments) && x.commitments.length)
    next.draft.commitments.push(
      ...(x.commitments as SessionState['draft']['commitments']).map(
        (item) => ({
          ...item,
          key: randomUUID(),
          cardKey,
          kind: 'post_close' as const,
        }),
      ),
    );
  else if (typeof x.amount === 'string' || typeof x.amount === 'number')
    next.draft.commitments.push({
      key: randomUUID(),
      cardKey,
      kind: 'post_close',
      description: 'Gastos posteriores al cierre',
      amount: String(x.amount),
      currency: x.currency === 'USD' ? 'USD' : 'ARS',
      dueMonth:
        typeof x.dueMonth === 'string'
          ? x.dueMonth
          : deps.now.toISOString().slice(0, 7) + '-01',
      paid: false,
    });
}

async function handlePostClose(ctx: StageContext) {
  const {
    session,
    next,
    msg,
    input,
    deps,
    result,
    stagePrompt,
    offTopic,
    choice,
  } = ctx;
  if (next.step !== 'post_close') return;
  const choiceClose = await choice(input, ['No', 'Sí'], deps.extractor);
  if (choiceClose === 0) {
    next.step = 'loan';
    return result(next, [stagePrompt(next)]);
  }
  const x = await deps.extractor.parsePostClose(
    msg.attachments.length ? msg.attachments : input,
  );
  if (x.offTopic) return result(session, [offTopic(session)]);
  savePostClose(ctx, x);
  next.step = 'loan';
  return result(next, [
    'Ahora veamos los préstamos. ¿Tenés alguno?\n1) Sí\n2) No',
  ]);
}

function validMatch(
  current: AmbiguousMatch | undefined,
): current is AmbiguousMatch {
  return (
    !!current &&
    typeof current.description === 'string' &&
    Array.isArray(current.categoryKeys) &&
    Array.isArray(current.categoryNames) &&
    current.categoryKeys.length > 0 &&
    current.categoryKeys.length === current.categoryNames.length
  );
}

function matchCursor(index: unknown, length: number) {
  const cursor = Number(index ?? 0);
  return Number.isInteger(cursor) && cursor >= 0 && cursor < length
    ? cursor
    : 0;
}

function askStatementStatus({ next, result }: StageContext) {
  next.step = 'statement_status';
  return result(next, [
    '¿Ya pagaste el resumen o está por pagar?\n1) Ya lo pagué\n2) Está por pagar',
  ]);
}

async function handleMatch(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    result,
    opts,
    scratch,
    offTopic,
    choice,
  } = ctx;
  if (next.step === 'match') {
    const rawMatches = scratch(next).ambiguousMatches;
    const matches = Array.isArray(rawMatches)
      ? (rawMatches as AmbiguousMatch[])
      : [];
    if (!matches.length) return askStatementStatus(ctx);
    const cursor = matchCursor(
      scratch(next).ambiguousMatchIndex,
      matches.length,
    );
    const current = matches[cursor];
    if (!validMatch(current)) {
      scratch(next).ambiguousMatches = [];
      return askStatementStatus(ctx);
    }
    const selected = await choice(
      input,
      [...current.categoryNames, 'Ninguno'],
      deps.extractor,
    );
    if (selected === undefined) return result(session, [offTopic(session)]);
    if (selected < current.categoryKeys.length)
      next.draft.matches.push({
        commitmentIndex: current.commitmentIndex,
        categoryKey: current.categoryKeys[selected],
        status: 'user_confirmed',
      });
    else
      next.draft.matches.push({
        commitmentIndex: current.commitmentIndex,
        categoryKey: current.categoryKeys[0],
        status: 'rejected',
      });
    if (cursor + 1 < matches.length) {
      scratch(next).ambiguousMatchIndex = cursor + 1;
      const following = matches[cursor + 1];
      return result(next, [
        `¿Cuál corresponde a “${following.description}”?\n${opts([...following.categoryNames, 'Ninguno'])}`,
      ]);
    }
    scratch(next).ambiguousMatches = undefined;
    return askStatementStatus(ctx);
  }
}

async function handleUnstructuredLoan(ctx: StageContext) {
  const { session, next, input, deps, result, scratch, offTopic } = ctx;
  const x = await deps.extractor.parseLoan(input);
  if (x.offTopic) return result(session, [offTopic(session)]);
  scratch(next).loan = {
    ...(scratch(next).loan ?? {}),
    ...(x.loan ?? x),
  };
  const data = scratch(next).loan as Record<string, unknown>;
  if (!data.monthlyPayment)
    return result(next, ['1) ¿Cuánto pagás de cuota por mes?']);
  if (!data.remainingInstallments)
    return result(next, [
      '2) ¿Cuántas cuotas te faltan? (o “voy por la 12 de 36”)',
    ]);
  if (!data.adjusts)
    return result(next, [
      '3) ¿La cuota es siempre igual o se ajusta?\n1) Siempre igual\n2) Se ajusta (UVA o tasa variable)\n3) No sé',
    ]);
  return result(next, [
    '¿Ya pagaste la de este mes?\n1) Sí\n2) Todavía no\nSi tenés el plan de pagos, mandame una foto; si no, con esto alcanza.\n1) Adjuntar plan\n2) Seguir',
  ]);
}

async function handleLoan(ctx: StageContext) {
  const { next, input, deps, result, choice, summaries } = ctx;
  if (next.step === 'loan') {
    const selected = await choice(input, ['Sí', 'No'], deps.extractor);
    if (selected === 1) {
      next.step = 'confirm_stage';
      return result(next, [summaries[5](next)]);
    }
    if (selected === undefined) return handleUnstructuredLoan(ctx);
    next.step = 'loan_data';
    return result(next, ['1) ¿Cuánto pagás de cuota por mes?']);
  }
}

async function handleLoanData(ctx: StageContext) {
  const { session, next, input, deps, result, scratch, offTopic } = ctx;
  if (next.step === 'loan_data') {
    const x = await deps.extractor.parseLoan(input);
    if (x.offTopic) return result(session, [offTopic(session)]);
    const loan = {
      ...((scratch(next).loan as object) ?? {}),
      ...((x.loan as object) ?? x),
    } as Record<string, unknown>;
    scratch(next).loan = loan;
    if (!loan.monthlyPayment)
      return result(next, ['1) ¿Cuánto pagás de cuota por mes?']);
    if (!loan.remainingInstallments)
      return result(next, [
        '2) ¿Cuántas cuotas te faltan? (o “voy por la 12 de 36”)',
      ]);
    if (!loan.adjusts)
      return result(next, [
        '3) ¿La cuota es siempre igual o se ajusta?\n1) Siempre igual\n2) Se ajusta (UVA o tasa variable)\n3) No sé',
      ]);
    next.step = 'loan_paid';
    return result(next, ['¿Ya pagaste la de este mes?\n1) Sí\n2) Todavía no']);
  }
}

async function handleLoanPaid(ctx: StageContext) {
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
  if (next.step === 'loan_paid') {
    const selected = await choice(input, ['Sí', 'Todavía no'], deps.extractor);
    if (selected === undefined) return result(session, [offTopic(session)]);
    const rawLoan = scratch(next).loan;
    if (!rawLoan || typeof rawLoan !== 'object') {
      next.step = 'loan_data';
      return result(next, [stagePrompt(next)]);
    }
    const loan = rawLoan as Record<string, unknown>;
    loan.paidMonth =
      selected === 0 ? deps.now.toISOString().slice(0, 7) + '-01' : undefined;
    scratch(next).loan = loan;
    next.step = 'loan_plan';
    return result(next, [
      'Si tenés el plan de pagos, mandame una foto; si no, con esto alcanza.\n1) Adjuntar plan\n2) Seguir',
    ]);
  }
}

function reusableLoanCategory(
  next: SessionState,
  loan: Record<string, unknown>,
) {
  const linkedCategories = new Set(
    next.draft.loans.flatMap((item) =>
      item.categoryKey ? [item.categoryKey] : [],
    ),
  );
  const standardCategory = next.draft.categories.find(
    (item) =>
      item.standardKey === 'loan_payment' ||
      normalizeOption(item.name) === normalizeOption('Cuota de un préstamo'),
  );
  if (!standardCategory) return;
  const standardDetail = next.draft.details.find(
    (item) => item.categoryKey === standardCategory.key,
  );
  const ownCategoryKey =
    typeof loan.categoryKey === 'string' ? loan.categoryKey : undefined;
  if (standardCategory.key === ownCategoryKey) return standardCategory;
  if (linkedCategories.has(standardCategory.key)) return;
  const amount = standardDetail?.occurrenceAmount;
  if (!amount || amount === String(loan.monthlyPayment))
    return standardCategory;
}

function uniqueCategoryName(next: SessionState, base: string) {
  let name = base;
  let suffix = 2;
  while (
    next.draft.categories.some(
      (item) => normalizeOption(item.name) === normalizeOption(name),
    )
  ) {
    name = `${base} ${suffix++}`;
  }
  return name;
}

function saveLoanDetail(
  next: SessionState,
  categoryKey: string,
  amount: string,
  currency: 'ARS' | 'USD',
) {
  const detail = next.draft.details.find(
    (item) => item.categoryKey === categoryKey,
  );
  if (detail) {
    detail.occurrenceAmount = amount;
    detail.frequency = 'monthly';
    detail.currency = currency;
  } else {
    next.draft.details.push({
      categoryKey,
      occurrenceAmount: amount,
      currency,
      frequency: 'monthly',
      isFixed: true,
      paymentMethod: 'transfer',
    });
  }
}

function ensureLoanCategory(
  next: SessionState,
  loan: Record<string, unknown>,
  label: string,
) {
  const loanCategory = reusableLoanCategory(next, loan) ?? {
    key: randomUUID(),
    name: uniqueCategoryName(next, `Préstamo ${label || 'sin nombre'}`),
    level: 'essential' as const,
    custom: true,
  };
  if (!next.draft.categories.some((item) => item.key === loanCategory.key))
    next.draft.categories.push(loanCategory);
  return loanCategory;
}

function saveLoan(ctx: StageContext, loan: Record<string, unknown>) {
  const { next, deps, scratch, result } = ctx;
  const label = typeof loan.label === 'string' ? loan.label.trim() : '';
  const loanCategory = ensureLoanCategory(next, loan, label);
  const amount = String(loan.monthlyPayment);
  const currency = loan.currency === 'USD' ? 'USD' : 'ARS';
  saveLoanDetail(next, loanCategory.key, amount, currency);
  next.draft.loans.push({
    key: randomUUID(),
    ...(label ? { label } : {}),
    monthlyPayment: amount,
    currency,
    remainingInstallments: Number(loan.remainingInstallments),
    asOfMonth: deps.now.toISOString().slice(0, 7) + '-01',
    adjusts:
      loan.adjusts === 'fixed'
        ? 'fixed'
        : loan.adjusts === 'adjusts'
          ? 'adjusts'
          : 'unknown',
    paidMonth: typeof loan.paidMonth === 'string' ? loan.paidMonth : undefined,
    paymentPlanAttached: Boolean(loan.paymentPlanAttached),
    categoryKey: loanCategory.key,
  });
  scratch(next).loan = undefined;
  next.step = 'card_more';
  return result(next, ['¿Tenés otra tarjeta o préstamo?\n1) Sí\n2) No']);
}

async function attachLoanPlan(ctx: StageContext) {
  const { session, next, msg, deps, result, scratch, stagePrompt, offTopic } =
    ctx;
  const plan = await deps.extractor.parseLoanPlan(msg.attachments);
  if (plan.offTopic) return result(session, [offTopic(session)]);
  const rawLoan = scratch(next).loan;
  if (!rawLoan || typeof rawLoan !== 'object') {
    next.step = 'loan';
    return result(next, [stagePrompt(next)]);
  }
  const loan = rawLoan as Record<string, unknown>;
  loan.paymentPlanAttached = true;
  if (Array.isArray(plan.payments)) loan.payments = plan.payments;
}

async function skipsLoanPlan({ input, choice, deps }: StageContext) {
  if (normalizeOption(input) === 'seguir') return true;
  if ((await choice(input, ['Seguir'], deps.extractor)) === 0) return true;
  return (
    (await choice(input, ['Adjuntar plan', 'Seguir'], deps.extractor)) === 1
  );
}

async function handleLoanPlan(ctx: StageContext) {
  const { next, msg, result, scratch, stagePrompt } = ctx;
  if (msg.attachments.length) {
    const reply = await attachLoanPlan(ctx);
    if (reply) return reply;
  } else if (!(await skipsLoanPlan(ctx))) {
    return result(next, ['Mandame la foto del plan o respondé “seguir”.']);
  }
  const rawLoan = scratch(next).loan;
  if (
    !rawLoan ||
    typeof rawLoan !== 'object' ||
    typeof (rawLoan as Record<string, unknown>).monthlyPayment !== 'string' ||
    typeof (rawLoan as Record<string, unknown>).remainingInstallments !==
      'number'
  ) {
    next.step = 'loan_data';
    return result(next, [stagePrompt(next)]);
  }
  return saveLoan(ctx, rawLoan as Record<string, unknown>);
}

async function handleCardMore(ctx: StageContext) {
  const { session, next, input, deps, result, offTopic, choice, summaries } =
    ctx;
  if (next.step === 'card_more') {
    const selected = await choice(input, ['Sí', 'No'], deps.extractor);
    if (selected === 0) {
      next.step = 'card';
      return result(next, [
        'Mandame foto o PDF del resumen de la tarjeta, o decime su marca y banco.',
      ]);
    }
    if (selected !== 1) return result(session, [offTopic(session)]);
    next.step = 'confirm_stage';
    return result(next, [summaries[5](next)]);
  }
}
export function onCardsAndLoansInput(ctx: StageContext) {
  if (ctx.next.stage !== 5) return undefined;
  if (ctx.next.step === 'card') return handleCard(ctx);
  if (ctx.next.step === 'card_identity') return handleCardIdentity(ctx);
  if (ctx.next.step === 'statement_status') return handleStatementStatus(ctx);
  if (ctx.next.step === 'post_close') return handlePostClose(ctx);
  if (ctx.next.step === 'match') return handleMatch(ctx);
  if (ctx.next.step === 'loan') return handleLoan(ctx);
  if (ctx.next.step === 'loan_data') return handleLoanData(ctx);
  if (ctx.next.step === 'loan_paid') return handleLoanPaid(ctx);
  if (ctx.next.step === 'loan_plan') return handleLoanPlan(ctx);
  if (ctx.next.step === 'card_more') return handleCardMore(ctx);
  return undefined;
}
