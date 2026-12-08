import {
  cardMore,
  cardName,
  cardPrompt,
  hasLoan,
  loanAdjustment,
  loanAdjustmentOptions,
  loanAmount,
  loanPaid,
  loanPlan,
  loanRemaining,
  matchStatement,
  postClose,
  postCloseAmount,
  statementIdentity,
  statementStatus,
} from './copy';
import { cardIdentityFromText } from './shared';

export function renderStage5(session: SessionState): string {
  const staticPrompts: Record<string, string> = {
    card: cardPrompt(
      session.draft.cards.find(
        (card) => card.key === session.draft.scratch?.statementCardKey,
      ) ??
        (session.draft.cards.length === 1 &&
        !session.draft.scratch?.activeCardKey
          ? session.draft.cards[0]
          : undefined),
    ),
    statement_status: statementStatus,
    post_close: postClose,
    loan: hasLoan,
    loan_paid: loanPaid,
    loan_plan: loanPlan,
  };
  if (staticPrompts[session.step]) return staticPrompts[session.step];
  if (session.step === 'card_identity')
    return statementIdentity(session.draft.cards);
  if (session.step === 'match') return renderMatchPrompt(session);
  if (session.step === 'loan_data') return renderLoanPrompt(session);
  return cardMore;
}

function renderMatchPrompt(session: SessionState) {
  const matches = session.draft.scratch?.ambiguousMatches as
    { description: string; categoryNames: string[] }[] | undefined;
  const index = Number(session.draft.scratch?.ambiguousMatchIndex ?? 0);
  const current = matches?.[index];
  return current
    ? matchStatement(current.description, current.categoryNames)
    : cardMore;
}

function renderLoanPrompt(session: SessionState) {
  const loan = session.draft.scratch?.loan as
    | {
        monthlyPayment?: string;
        remainingInstallments?: number;
        adjusts?: string;
      }
    | undefined;
  if (!loan?.monthlyPayment) return loanAmount;
  if (loan.remainingInstallments === undefined) return loanRemaining;
  if (!loan.adjusts) return loanAdjustment;
  return loanPaid;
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

function cardIdentity(x: StatementResult) {
  const extracted = x.card as { brand?: string; bank?: string } | undefined;
  return {
    brand: x.brand ?? extracted?.brand,
    bank: x.bank ?? extracted?.bank,
  };
}

function parsedCardIdentity(x: StatementResult) {
  const { brand, bank } = cardIdentity(x);
  if (typeof brand === 'string' && brand && typeof bank === 'string' && bank)
    return { brand, bank };
}

function findCard(ctx: StageContext, brand: string, bank: string): Card {
  const { next, normalizeBrand } = ctx;
  return (
    next.draft.cards.find(
      (item) =>
        item.brand === normalizeBrand(brand) &&
        normalizeOption(item.bank) === normalizeOption(bank),
    ) ?? { key: randomUUID(), brand: normalizeBrand(brand), bank }
  );
}

function resolveCard(
  ctx: StageContext,
  identity: { brand: string; bank: string },
) {
  const { next } = ctx;
  const card = findCard(ctx, identity.brand, identity.bank);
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

function handleParsedCard(
  ctx: StageContext,
  x: StatementResult,
  identity: { brand: string; bank: string },
) {
  const { next, result, stagePrompt, scratch } = ctx;
  const card = resolveCard(ctx, identity);
  scratch(next).statementCardKey = undefined;
  scratch(next).activeCardKey = card.key;
  const ambiguous = saveCommitments(ctx, card.key, x);
  if (ambiguous.length) {
    scratch(next).ambiguousMatches = ambiguous;
    scratch(next).ambiguousMatchIndex = 0;
    next.step = 'match';
    return result(next, [stagePrompt(next)]);
  }
  next.step = 'statement_status';
  return result(next, [stagePrompt(next)]);
}

function askForStatement(
  ctx: StageContext,
  identity: { brand: string; bank: string },
) {
  const { next, result, stagePrompt, scratch } = ctx;
  const card = resolveCard(ctx, identity);
  scratch(next).statementCardKey = card.key;
  next.step = 'card';
  return result(next, [stagePrompt(next)]);
}

async function handleCard(ctx: StageContext) {
  const { next, msg, input, deps, result, stagePrompt } = ctx;
  if (!msg.attachments.length) {
    if (/^no tengo tarjetas?$/.test(normalizeOption(input))) {
      next.step = 'loan';
      return result(next, [stagePrompt(next)]);
    }
    const identity = cardIdentityFromText(input);
    if (identity) return askForStatement(ctx, identity);
  }
  const x = await deps.extractor.parseCardStatement(
    msg.attachments.length ? msg.attachments : input,
  );
  return processStatement(ctx, x);
}

function processStatement(ctx: StageContext, x: StatementResult) {
  const { session, next, msg, result, scratch, offTopic } = ctx;
  if (x.offTopic) return result(session, offTopic(session));
  const hasStatement =
    msg.attachments.length > 0 || Array.isArray(x.commitments);
  const identity = parsedCardIdentity(x);
  if (!hasStatement)
    return identity
      ? askForStatement(ctx, identity)
      : result(session, offTopic(session));
  const selected = next.draft.cards.find(
    (card) => card.key === scratch(next).statementCardKey,
  );
  const card = identity ?? selected;
  return card
    ? handleParsedCard(ctx, x, card)
    : requestStatementIdentity(ctx, x);
}

function requestStatementIdentity(ctx: StageContext, x: StatementResult) {
  const { next, result, scratch, stagePrompt } = ctx;
  scratch(next).pendingCardStatement = x;
  next.step = 'card_identity';
  return result(next, [stagePrompt(next)]);
}

async function identifyCard({ next, input, deps, choice }: StageContext) {
  const identity = cardIdentityFromText(input);
  if (identity) return identity;
  const cards = next.draft.cards;
  if (cards.length) {
    const selected = await choice(input, cards.map(cardName), deps.extractor);
    if (selected !== undefined) return cards[selected];
  }
  const parsed = await deps.extractor.parseCardStatement(input);
  if (!parsed.offTopic) return parsedCardIdentity(parsed);
}

async function handleCardIdentity(ctx: StageContext) {
  const { next, result, scratch, offTopic, session } = ctx;
  const identity = await identifyCard(ctx);
  if (!identity) return result(session, offTopic(session));
  const pending = scratch(next).pendingCardStatement as
    StatementResult | undefined;
  scratch(next).pendingCardStatement = undefined;
  return pending
    ? handleParsedCard(ctx, pending, identity)
    : askForStatement(ctx, identity);
}

async function handleStatementStatus(ctx: StageContext) {
  const { session, next, input, deps, result, scratch, offTopic, choice } = ctx;
  if (next.step === 'statement_status') {
    const selected = await choice(
      input,
      ['Ya lo pagué', 'Está por pagar'],
      deps.extractor,
    );
    if (selected === undefined) return result(session, offTopic(session));
    const start = Number(scratch(next).cardCommitmentStart ?? 0);
    const month = deps.now.toISOString().slice(0, 7);
    for (const commitment of next.draft.commitments.slice(start))
      if (
        commitment.kind === 'statement_balance' ||
        (commitment.kind === 'installment' &&
          commitment.dueMonth.startsWith(month))
      )
        commitment.paid = selected === 0;
    next.step = 'post_close';
    return result(next, [ctx.stagePrompt(next)]);
  }
}

function savePostClose(ctx: StageContext, x: StatementResult) {
  const { next, deps, scratch } = ctx;
  const activeCardKey = scratch(next).activeCardKey;
  const cardKey = typeof activeCardKey === 'string' ? activeCardKey : '';
  if (Array.isArray(x.commitments) && x.commitments.length) {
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
    return true;
  }
  if (typeof x.amount !== 'string' && typeof x.amount !== 'number')
    return false;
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
        : new Date(
            Date.UTC(deps.now.getUTCFullYear(), deps.now.getUTCMonth() + 1, 1),
          )
            .toISOString()
            .slice(0, 10),
    paid: false,
  });
  return true;
}

async function handlePostClose(ctx: StageContext) {
  const { session, next, msg, input, deps, result, stagePrompt, offTopic } =
    ctx;
  const answer = msg.attachments.length ? '' : normalizeOption(input);
  if (answer === 'no') {
    next.step = 'loan';
    return result(next, [stagePrompt(next)]);
  }
  if (answer === 'si') return result(next, [postCloseAmount]);
  const x = await deps.extractor.parsePostClose(
    msg.attachments.length ? msg.attachments : input,
  );
  if (x.offTopic || !savePostClose(ctx, x))
    return result(session, offTopic(session));
  next.step = 'loan';
  return result(next, [stagePrompt(next)]);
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

function askStatementStatus({ next, result, stagePrompt }: StageContext) {
  next.step = 'statement_status';
  return result(next, [stagePrompt(next)]);
}

async function handleMatch(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    result,
    stagePrompt,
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
    if (selected === undefined) return result(session, offTopic(session));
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
      return result(next, [stagePrompt(next)]);
    }
    scratch(next).ambiguousMatches = undefined;
    return askStatementStatus(ctx);
  }
}

async function handleLoan(ctx: StageContext) {
  const { next, input, deps, result, choice, summaries, stagePrompt } = ctx;
  if (next.step === 'loan') {
    const selected = await choice(input, ['Sí', 'No'], deps.extractor);
    if (selected === 1) {
      next.step = 'confirm_stage';
      return result(next, [summaries[5](next)]);
    }
    next.step = 'loan_data';
    if (selected === undefined) return handleLoanData(ctx);
    return result(next, [stagePrompt(next)]);
  }
}

async function extractLoanFields(
  { input, deps, choice }: StageContext,
  pending?: Record<string, unknown>,
) {
  if (pending?.monthlyPayment && pending.remainingInstallments !== undefined) {
    const adjustment = await choice(
      input,
      loanAdjustmentOptions,
      deps.extractor,
    );
    if (adjustment !== undefined)
      return { adjusts: ['fixed', 'adjusts', 'unknown'][adjustment] };
  }
  const x = await deps.extractor.parseLoan(input);
  if (!x.offTopic) return (x.loan ?? x) as Record<string, unknown>;
}

async function handleLoanData(ctx: StageContext) {
  const { session, next, result, scratch, offTopic, stagePrompt } = ctx;
  const pending = scratch(next).loan as Record<string, unknown> | undefined;
  const fields = await extractLoanFields(ctx, pending);
  if (
    !fields ||
    !['monthlyPayment', 'remainingInstallments', 'adjusts'].some(
      (key) => fields[key] != null,
    )
  )
    return result(session, offTopic(session));
  const loan = { ...pending, ...fields };
  scratch(next).loan = loan;
  if (
    loan.monthlyPayment &&
    loan.remainingInstallments !== undefined &&
    loan.adjusts
  )
    next.step = 'loan_paid';
  return result(next, [stagePrompt(next)]);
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
    if (selected === undefined) return result(session, offTopic(session));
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
    return result(next, [stagePrompt(next)]);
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
      item.standardKey === 'loans' ||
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
    standardKey: 'loans',
    custom: false,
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
  return result(next, [cardMore]);
}

async function attachLoanPlan(ctx: StageContext) {
  const { session, next, msg, deps, result, scratch, stagePrompt, offTopic } =
    ctx;
  const plan = await deps.extractor.parseLoanPlan(msg.attachments);
  if (plan.offTopic) return result(session, offTopic(session));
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
  return (
    (await choice(input, ['Adjuntar plan', 'Seguir'], deps.extractor)) === 1
  );
}

async function handleLoanPlan(ctx: StageContext) {
  const { session, next, msg, result, scratch, stagePrompt, offTopic } = ctx;
  if (msg.attachments.length) {
    const reply = await attachLoanPlan(ctx);
    if (reply) return reply;
  } else if (!(await skipsLoanPlan(ctx))) {
    return result(session, offTopic(session));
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
      return result(next, [ctx.stagePrompt(next)]);
    }
    if (selected !== 1) return result(session, offTopic(session));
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
