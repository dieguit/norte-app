import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { RECURRING_EXPENSE_SOURCES } from '@repo/shared-types';
import BigNumber from 'bignumber.js';
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { DATABASE_CONNECTION } from '../database/database.constants';
import type {
  Database,
  Executor,
  Transaction,
} from '../database/database.types';
import { getOrCreateExpenseSource } from '../expenses/expense-sources';
import {
  expenses,
  financialProfiles,
  incomes,
} from '../profile/profile.schema';
import {
  budgetCategories,
  cardCommitments,
  cardDeclaredMatches,
  creditCards,
  declaredIntents,
  loans,
  onboardingBaselines,
  onboardingSessions,
} from './onboarding.schema';
import type {
  BaselinePublish,
  Draft,
  DraftIncome,
  SessionState,
} from './onboarding.types';
import { findCategoryOption } from './stages/copy';

type SessionRow = typeof onboardingSessions.$inferSelect;
type Outbox = SessionRow['outbox'];
const sessions = onboardingSessions;
const toSession = (row: SessionState): SessionState => ({
  userId: row.userId,
  revision: row.revision,
  path: row.path,
  stage: row.stage,
  step: row.step,
  mode: row.mode,
  status: row.status,
  draft: row.draft,
  startedAt: row.startedAt,
  completedAt: row.completedAt,
  lastInboundAt: row.lastInboundAt,
  lastPromptAt: row.lastPromptAt,
  nudgeCount: row.nudgeCount,
  cardsOffer: row.cardsOffer,
  cardsOfferSentAt: row.cardsOfferSentAt,
  playlistToken: row.playlistToken,
});
const monthCount = { monthly: 1, bimonthly: 2, quarterly: 3, annual: 12 };
const incomeKinds = new Set<string>([
  'salary',
  'independent',
  'pension',
  'rent',
  'investments',
  'family_support',
  'asset_sale',
  'bonus',
  'occasional_work',
  'gift_inheritance',
  'refund',
  'extraordinary_income',
  'uncategorized',
]);
const normalizeName = (name: string) =>
  name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
const truncateLabel = (label: string) =>
  Array.from(label).slice(0, 120).join('');

function appendMessages(outbox: Outbox, processedIds: string[]) {
  const ids = sql`(${sessions.processedMessageIds} || ${sql.param(processedIds, sessions.processedMessageIds)}::text[])`;
  return {
    outbox: sql`${sessions.outbox} || ${JSON.stringify(outbox)}::jsonb`,
    processedMessageIds: sql`${ids}[greatest(cardinality(${ids}) - 49, 1):]`,
  };
}

function isBaselineDuplicate(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    error.constraint === 'onboarding_baselines_user_id_key'
  ) {
    return true;
  }
  return 'cause' in error && isBaselineDuplicate(error.cause);
}

function incomeRows(userId: string, cutoverMonth: string, income: DraftIncome) {
  const recurring = income.frequency === 'monthly';
  const months = recurring ? [cutoverMonth] : income.expectedMonths;
  if (!months?.length)
    throw new Error('Non-monthly income requires expected months');
  return months.map((effectiveMonth) => ({
    userId,
    concept: truncateLabel(income.label),
    sourceKind:
      income.kind && incomeKinds.has(income.kind)
        ? income.kind
        : 'uncategorized',
    amount: income.amount,
    currency: income.currency,
    effectiveMonth,
    recurring,
    payDay: income.payDay,
    receivedMonth: income.receivedMonth,
    frequency: income.frequency,
    isFixed: income.isFixed,
  }));
}

async function lockSession(tx: Transaction, userId: string) {
  const [row] = await tx
    .select()
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .for('update');
  return row;
}

async function readBaseline(executor: Executor, userId: string) {
  return executor.query.onboardingBaselines.findFirst({
    where: eq(onboardingBaselines.userId, userId),
  });
}

async function insertCards(tx: Transaction, userId: string, draft: Draft) {
  const ids = new Map<string, string>();
  for (const { key, brand, bank, closingDay, dueDay } of draft.cards) {
    const [inserted] = await tx
      .insert(creditCards)
      .values({ userId, brand, bank, closingDay, dueDay })
      .returning({ id: creditCards.id });
    ids.set(key, inserted.id);
  }
  return ids;
}

async function insertCommitments(
  tx: Transaction,
  draft: Draft,
  cardIds: Map<string, string>,
  expenseIds: Map<string, string>,
) {
  const ids = new Map<number, string>();
  for (const [
    index,
    {
      cardKey,
      kind,
      description,
      installmentNumber,
      installmentTotal,
      amount,
      currency,
      dueMonth,
      statementMonth,
      paid,
    },
  ] of draft.commitments.entries()) {
    const cardId = cardIds.get(cardKey);
    if (!cardId) throw new Error(`Missing card for commitment ${index}`);
    const [inserted] = await tx
      .insert(cardCommitments)
      .values({
        cardId,
        kind,
        description,
        installmentNumber,
        installmentTotal,
        amount,
        currency,
        dueMonth,
        statementMonth,
        paid,
      })
      .returning({ id: cardCommitments.id });
    ids.set(index, inserted.id);
  }
  const matches = draft.matches.flatMap(
    ({ commitmentIndex, categoryKey, status }) => {
      const commitmentId = ids.get(commitmentIndex);
      const expenseId = expenseIds.get(categoryKey);
      return commitmentId && expenseId
        ? [{ commitmentId, expenseId, status }]
        : [];
    },
  );
  if (matches.length) await tx.insert(cardDeclaredMatches).values(matches);
}

async function insertLoans(
  tx: Transaction,
  userId: string,
  draftLoans: Draft['loans'],
  expenseIds: Map<string, string>,
) {
  if (!draftLoans.length) return;
  await tx.insert(loans).values(
    draftLoans.map(
      ({
        categoryKey,
        monthlyPayment,
        currency,
        remainingInstallments,
        asOfMonth,
        adjusts,
        paidMonth,
        paymentPlanAttached,
      }) => ({
        userId,
        expenseId: categoryKey ? expenseIds.get(categoryKey) : undefined,
        monthlyPayment,
        currency,
        remainingInstallments,
        asOfMonth,
        adjusts,
        paidMonth,
        paymentPlanAttached,
      }),
    ),
  );
}

async function cutover(tx: Transaction, userId: string, month: string) {
  for (const table of [incomes, expenses]) {
    await tx
      .update(table)
      .set({
        // Future-effective rows need an empty range, not an end before their start.
        endMonth: sql`greatest(${table.effectiveMonth}, ${month}::date)`,
      })
      .where(
        and(
          eq(table.userId, userId),
          eq(table.recurring, true),
          or(isNull(table.endMonth), gt(table.endMonth, month)),
        ),
      );
  }
}

async function insertBudget(
  tx: Transaction,
  userId: string,
  draft: Pick<Draft, 'categories' | 'details'>,
  effectiveMonth: string,
  cardIds: Map<string, string>,
) {
  const ids = new Map<string, string>();
  const details = new Map(
    draft.details.map((detail) => [detail.categoryKey, detail]),
  );
  for (const category of draft.categories) {
    const detail = details.get(category.key);
    const saved = await writeCategory(
      tx,
      userId,
      category,
      detail?.occurrenceAmount == null,
    );
    if (!detail) continue;
    const expense = await insertPlannedExpense(tx, userId, {
      ...saved,
      category,
      detail,
      effectiveMonth,
      cardIds,
    });
    if (expense) ids.set(category.key, expense.id);
  }
  return ids;
}

async function writeCategory(
  tx: Transaction,
  userId: string,
  category: Draft['categories'][number],
  pendingAmount: boolean,
  categoryId?: string,
) {
  const { name, level } = category;
  const key = category.standardKey;
  const standardKey =
    key === 'loan_payment'
      ? 'loans'
      : key && Object.hasOwn(RECURRING_EXPENSE_SOURCES, key)
        ? key
        : findCategoryOption(name)?.[0];
  const source = standardKey
    ? { sourceKind: standardKey, sourceId: null }
    : {
        sourceKind: 'custom',
        sourceId: await getOrCreateExpenseSource(
          tx,
          userId,
          truncateLabel(name),
        ),
      };
  if (!categoryId) {
    const [inserted] = await tx
      .insert(budgetCategories)
      .values({
        userId,
        standardKey,
        name: truncateLabel(name),
        level,
        custom: !standardKey,
        visible: true,
        normalizedName: normalizeName(name),
        pendingAmount,
      })
      .returning({ id: budgetCategories.id });
    return { categoryId: inserted.id, source };
  }
  if (!pendingAmount) {
    await tx
      .update(budgetCategories)
      .set({ pendingAmount: false })
      .where(
        and(
          eq(budgetCategories.userId, userId),
          eq(budgetCategories.id, categoryId),
        ),
      );
  }
  return { categoryId, source };
}

async function insertPlannedExpense(
  tx: Transaction,
  userId: string,
  plan: {
    categoryId: string;
    source: { sourceKind: string; sourceId: string | null };
    category: Draft['categories'][number];
    detail: Draft['details'][number];
    effectiveMonth: string;
    cardIds: Map<string, string>;
  },
) {
  const { categoryId, source, category, detail, effectiveMonth, cardIds } =
    plan;
  const { level } = category;
  const {
    occurrenceAmount,
    frequency,
    currency,
    isFixed,
    paymentMethod,
    cardKey,
    dueDay,
  } = detail;
  if (occurrenceAmount == null) return;
  const estimate = new BigNumber(occurrenceAmount)
    .dividedBy(monthCount[frequency])
    .toFixed(2);
  const planAmount = new BigNumber(
    level === 'essential' ? estimate : (detail.maxAmount ?? estimate),
  ).decimalPlaces(2);
  const amount = planAmount.toFixed(2);
  if (level !== 'essential' || planAmount.isZero()) {
    await tx.insert(declaredIntents).values({
      userId,
      categoryId,
      estimatedAmount: estimate,
      maxAmount: amount,
      difference: new BigNumber(estimate).minus(amount).toFixed(2),
    });
  }
  if (planAmount.isZero()) return;
  const [expense] = await tx
    .insert(expenses)
    .values({
      userId,
      categoryId,
      concept: null,
      level,
      amount,
      occurrenceAmount,
      estimatedAmount: estimate,
      currency,
      frequency,
      isFixed,
      paymentMethod,
      cardId:
        paymentMethod === 'card' && cardKey ? cardIds.get(cardKey) : undefined,
      dueDay,
      recurring: true,
      effectiveMonth,
      ...source,
    })
    .returning({ id: expenses.id });
  return expense;
}

async function completeSession(
  tx: Transaction,
  session: SessionState,
  completedAt: Date,
  finalReply: string,
  messageId?: string,
) {
  await tx
    .update(sessions)
    .set({
      ...toSession(session),
      revision: session.revision + 1,
      status: 'completed',
      mode: 'initial',
      completedAt,
      lastPromptAt: sql`greatest(${sessions.lastPromptAt}, ${session.lastPromptAt}::timestamptz)`,
      ...appendMessages(
        [{ id: randomUUID(), text: finalReply }],
        messageId ? [messageId] : [],
      ),
    })
    .where(eq(sessions.userId, session.userId));
}

async function findPublishedBudget(
  tx: Transaction,
  userId: string,
  draft: Draft,
  baseline: Awaited<ReturnType<typeof readBaseline>>,
) {
  const categories = await tx.query.budgetCategories.findMany({
    where: eq(budgetCategories.userId, userId),
  });
  const categoryIds = new Map(
    categories.map((row) => [row.normalizedName, row.id]),
  );
  const published = await tx.query.expenses.findMany({
    where: and(
      eq(expenses.userId, userId),
      eq(expenses.recurring, true),
      baseline
        ? eq(expenses.effectiveMonth, baseline.snapshot.cutoverMonth)
        : undefined,
    ),
  });
  const publishedIds = new Map(
    published.map((row) => [row.categoryId, row.id]),
  );
  const baselineNames = new Map(
    baseline?.snapshot.draft.categories.map(({ key, name }) => [key, name]),
  );
  const expenseIds = new Map(
    draft.categories.flatMap(({ key, name }) => {
      const categoryId = categoryIds.get(
        normalizeName(baselineNames.get(key) ?? name),
      );
      const expenseId = categoryId ? publishedIds.get(categoryId) : undefined;
      return expenseId ? [[key, expenseId] as const] : [];
    }),
  );
  const pendingCategoryIds = new Set(
    categories.filter((row) => row.pendingAmount).map((row) => row.id),
  );
  return { categoryIds, baselineNames, expenseIds, pendingCategoryIds };
}

async function backfillCardLinks(
  tx: Transaction,
  userId: string,
  details: Draft['details'],
  expenseIds: Map<string, string>,
  cardIds: Map<string, string>,
) {
  for (const detail of details) {
    const expenseId = expenseIds.get(detail.categoryKey);
    const cardId = detail.cardKey ? cardIds.get(detail.cardKey) : undefined;
    if (expenseId && cardId && detail.paymentMethod === 'card') {
      await tx
        .update(expenses)
        .set({ cardId })
        .where(and(eq(expenses.userId, userId), eq(expenses.id, expenseId)));
    }
  }
}

function installmentDetail(
  draft: Draft,
  loan: Draft['loans'][number],
  key: string,
): Draft['details'][number] {
  const detail = draft.details.find((row) => row.categoryKey === key);
  if (detail?.occurrenceAmount != null) return detail;
  return {
    categoryKey: key,
    occurrenceAmount: loan.monthlyPayment,
    currency: loan.currency,
    frequency: 'monthly',
    isFixed: loan.adjusts === 'fixed',
  };
}

function findInstallmentCategory(
  draft: Draft,
  baselineDraft: Draft | undefined,
  budget: Awaited<ReturnType<typeof findPublishedBudget>>,
  key: string,
) {
  const category =
    draft.categories.find((row) => row.key === key) ??
    baselineDraft?.categories.find((row) => row.key === key);
  if (!category) return;
  const normalizedName = normalizeName(
    budget.baselineNames.get(key) ?? category.name,
  );
  const categoryId = budget.categoryIds.get(normalizedName);
  if (categoryId !== undefined && !budget.pendingCategoryIds.has(categoryId))
    return;
  return { category, normalizedName, categoryId };
}

async function insertFollowupInstallments(
  tx: Transaction,
  userId: string,
  draft: Draft,
  baselineDraft: Draft | undefined,
  budget: Awaited<ReturnType<typeof findPublishedBudget>>,
  cardIds: Map<string, string>,
) {
  const { categoryIds, expenseIds } = budget;
  const publishedLoanKeys = new Set(
    baselineDraft?.loans.map((loan) => loan.key),
  );
  const newLoans = draft.loans.filter(
    (loan) => !publishedLoanKeys.has(loan.key),
  );
  for (const loan of newLoans) {
    const key = loan.categoryKey;
    if (!key || expenseIds.has(key)) continue;
    const found = findInstallmentCategory(draft, baselineDraft, budget, key);
    if (!found) continue;
    const { category, normalizedName, categoryId } = found;
    const detail = installmentDetail(draft, loan, key);
    const saved = await writeCategory(tx, userId, category, false, categoryId);
    const expense = await insertPlannedExpense(tx, userId, {
      ...saved,
      category,
      detail,
      effectiveMonth: loan.asOfMonth,
      cardIds,
    });
    categoryIds.set(normalizedName, '');
    if (expense) expenseIds.set(key, expense.id);
  }
  return newLoans;
}

@Injectable()
export class OnboardingRepository {
  constructor(@Inject(DATABASE_CONNECTION) private readonly db: Database) {}

  private readSession(userId: string) {
    return this.db.query.onboardingSessions.findFirst({
      where: eq(sessions.userId, userId),
    });
  }

  async getSession(userId: string): Promise<SessionState | null> {
    const row = await this.readSession(userId);
    return row ? toSession(row) : null;
  }

  async createSession(session: SessionState): Promise<SessionState> {
    const [row] = await this.db
      .insert(sessions)
      .values(toSession(session))
      .onConflictDoNothing({ target: sessions.userId })
      .returning();
    return toSession(row ?? (await this.readSession(session.userId))!);
  }

  async saveSession(
    expectedRevision: number,
    next: SessionState,
    o: { outbox: Outbox; processedIds: string[] },
  ): Promise<boolean> {
    const rows = await this.db
      .update(sessions)
      .set({
        ...toSession(next),
        revision: expectedRevision + 1,
        lastPromptAt: sql`greatest(${sessions.lastPromptAt}, ${next.lastPromptAt}::timestamptz)`,
        ...appendMessages(o.outbox, o.processedIds),
      })
      .where(
        and(
          eq(sessions.userId, next.userId),
          eq(sessions.revision, expectedRevision),
        ),
      )
      .returning({ userId: sessions.userId });
    return rows.length > 0;
  }

  async isProcessed(userId: string, messageId: string): Promise<boolean> {
    return (
      (await this.readSession(userId))?.processedMessageIds.includes(
        messageId,
      ) ?? false
    );
  }

  async pendingOutbox(userId: string): Promise<Outbox> {
    return (await this.readSession(userId))?.outbox ?? [];
  }

  async markDelivered(userId: string, ids: string[], at: Date): Promise<void> {
    if (!ids.length) return;
    await this.db
      .update(sessions)
      .set({
        outbox: sql`coalesce((
        select jsonb_agg(item order by ord)
        from jsonb_array_elements(${sessions.outbox}) with ordinality as pending(item, ord)
        where not (${JSON.stringify(ids)}::jsonb ? (item ->> 'id'))
      ), '[]'::jsonb)`,
        lastPromptAt: sql`greatest(${sessions.lastPromptAt}, ${at}::timestamptz)`,
      })
      .where(eq(sessions.userId, userId));
  }

  async publishBaseline(
    p: BaselinePublish,
    messageId?: string,
  ): Promise<'published' | 'already' | 'conflict'> {
    const {
      session,
      cutoverMonth,
      totals,
      fxUsdArs,
      durationSeconds,
      finalReply,
    } = p;
    const { userId, draft } = session;
    try {
      return await this.db.transaction(async (tx) => {
        const current = await lockSession(tx, userId);
        if (await readBaseline(tx, userId)) return 'already';
        if (current?.revision !== session.revision) return 'conflict';
        const profile = { baseCurrency: 'ARS', expensesKnowledge: 'known' };
        await tx
          .insert(financialProfiles)
          .values({ userId, ...profile })
          .onConflictDoUpdate({
            target: financialProfiles.userId,
            set: profile,
          });
        await cutover(tx, userId, cutoverMonth);
        const newIncomes = draft.incomes.flatMap((income) =>
          incomeRows(userId, cutoverMonth, income),
        );
        if (newIncomes.length) await tx.insert(incomes).values(newIncomes);
        const cardIds =
          session.path === 'full'
            ? await insertCards(tx, userId, draft)
            : new Map<string, string>();
        const expenseIds = await insertBudget(
          tx,
          userId,
          draft,
          cutoverMonth,
          cardIds,
        );
        await insertLoans(tx, userId, draft.loans, expenseIds);
        if (session.path === 'full')
          await insertCommitments(tx, draft, cardIds, expenseIds);
        const confirmedAt = new Date();
        await tx.insert(onboardingBaselines).values({
          userId,
          confirmedAt,
          incomeTotal: totals.income,
          essentialTotal: totals.essential,
          reducibleMaxTotal: totals.reducibleMax,
          treatMaxTotal: totals.treatMax,
          savingsCapacity: totals.capacity,
          fxUsdArs,
          durationSeconds,
          snapshot: structuredClone({ draft, totals, fxUsdArs, cutoverMonth }),
        });
        await tx
          .update(financialProfiles)
          .set({
            onboardingCompleted: true,
            plannedMonthlyContribution: BigNumber.maximum(
              totals.capacity,
              0,
            ).toFixed(2),
          })
          .where(eq(financialProfiles.userId, userId));
        await completeSession(tx, session, confirmedAt, finalReply, messageId);
        return 'published';
      });
    } catch (error) {
      if (isBaselineDuplicate(error)) return 'already';
      throw error;
    }
  }

  async publishCards(
    session: SessionState,
    finalReply: string,
    messageId?: string,
  ): Promise<boolean> {
    const { userId, draft } = session;
    return this.db.transaction(async (tx) => {
      const current = await lockSession(tx, userId);
      if (current?.revision !== session.revision) return false;
      const baseline = await readBaseline(tx, userId);
      const budget = await findPublishedBudget(tx, userId, draft, baseline);
      const { expenseIds } = budget;
      const cardIds = await insertCards(tx, userId, draft);
      await backfillCardLinks(tx, userId, draft.details, expenseIds, cardIds);
      const newLoans = await insertFollowupInstallments(
        tx,
        userId,
        draft,
        baseline?.snapshot.draft,
        budget,
        cardIds,
      );
      await insertCommitments(tx, draft, cardIds, expenseIds);
      await insertLoans(tx, userId, newLoans, expenseIds);
      await completeSession(
        tx,
        session,
        current.completedAt ?? new Date(),
        finalReply,
        messageId,
      );
      return true;
    });
  }

  async hasBaseline(userId: string): Promise<boolean> {
    return Boolean(await readBaseline(this.db, userId));
  }

  async baselineSummary(userId: string) {
    const row = await readBaseline(this.db, userId);
    return row
      ? { confirmedAt: row.confirmedAt, totals: row.snapshot.totals }
      : null;
  }

  async findUserIdByPlaylistToken(token: string): Promise<string | null> {
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(token)) return null;
    const row = await this.db.query.onboardingSessions.findFirst({
      columns: { userId: true },
      where: eq(sessions.playlistToken, token),
    });
    return row?.userId ?? null;
  }

  async cronCandidates(now: Date): Promise<SessionState[]> {
    const rows = await this.db.query.onboardingSessions.findMany({
      where: or(
        eq(sessions.status, 'active'),
        and(
          eq(sessions.status, 'completed'),
          eq(sessions.path, 'basic'),
          eq(sessions.cardsOffer, 'none'),
          lte(
            sessions.completedAt,
            new Date(now.getTime() - 24 * 60 * 60 * 1000),
          ),
        ),
        sql`${sessions.outbox} <> '[]'::jsonb`,
      ),
    });
    return rows.map(toSession);
  }
}
