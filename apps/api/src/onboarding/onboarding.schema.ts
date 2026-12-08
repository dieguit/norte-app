import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  createdAt,
  currencyIn,
  moneyAmount,
  timestamps,
} from '../database/columns';
import {
  budgetCategories,
  creditCards,
  expenses,
} from '../profile/profile.schema';
import type { CapacityTotals, Draft, SessionState } from './onboarding.types';

export { budgetCategories, creditCards };

const instant = (name: string) => timestamp(name, { withTimezone: true });
const month = (name: string) => date(name, { mode: 'string' });
const id = () => uuid('id').defaultRandom().primaryKey();
const userId = () => text('user_id').notNull();
const currency = () => varchar('currency', { length: 3 }).notNull();

export const onboardingSessions = pgTable(
  'onboarding_sessions',
  {
    userId: text('user_id').primaryKey(),
    revision: integer('revision').notNull(),
    path: text('path').$type<NonNullable<SessionState['path']>>(),
    stage: integer('stage').notNull(),
    step: varchar('step').notNull(),
    mode: text('mode').$type<SessionState['mode']>().notNull(),
    status: text('status').$type<SessionState['status']>().notNull(),
    draft: jsonb('draft').$type<Draft>().notNull(),
    outbox: jsonb('outbox')
      .$type<{ id: string; text: string }[]>()
      .notNull()
      .default([]),
    processedMessageIds: text('processed_message_ids')
      .array()
      .notNull()
      .default([]),
    startedAt: instant('started_at').notNull(),
    completedAt: instant('completed_at'),
    lastInboundAt: instant('last_inbound_at'),
    lastPromptAt: instant('last_prompt_at'),
    nudgeCount: integer('nudge_count').notNull(),
    cardsOffer: text('cards_offer')
      .$type<SessionState['cardsOffer']>()
      .notNull(),
    cardsOfferSentAt: instant('cards_offer_sent_at'),
    playlistToken: uuid('playlist_token').notNull(),
    ...timestamps(),
  },
  (t) => [
    check(
      'onboarding_sessions_path_check',
      sql`${t.path} in ('basic', 'full')`,
    ),
    check(
      'onboarding_sessions_mode_check',
      sql`${t.mode} in ('initial', 'cards_followup')`,
    ),
    check(
      'onboarding_sessions_status_check',
      sql`${t.status} in ('active', 'completed')`,
    ),
    check(
      'onboarding_sessions_cards_offer_check',
      sql`${t.cardsOffer} in ('none', 'sent', 'accepted', 'declined')`,
    ),
  ],
);

export const cardCommitments = pgTable(
  'card_commitments',
  {
    id: id(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => creditCards.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    description: text('description').notNull(),
    installmentNumber: integer('installment_number'),
    installmentTotal: integer('installment_total'),
    amount: moneyAmount().notNull(),
    currency: currency(),
    dueMonth: month('due_month').notNull(),
    statementMonth: month('statement_month'),
    paid: boolean('paid').notNull(),
  },
  (t) => [
    check(
      'card_commitments_kind_check',
      sql`${t.kind} in ('statement_balance', 'installment', 'post_close')`,
    ),
    check('card_commitments_currency_check', currencyIn(t.currency)),
  ],
);

export const cardDeclaredMatches = pgTable(
  'card_declared_matches',
  {
    commitmentId: uuid('commitment_id')
      .notNull()
      .references(() => cardCommitments.id, { onDelete: 'cascade' }),
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.commitmentId, t.expenseId] }),
    check(
      'card_declared_matches_status_check',
      sql`${t.status} in ('matched', 'user_confirmed', 'rejected')`,
    ),
  ],
);

export const loans = pgTable(
  'loans',
  {
    id: id(),
    userId: userId(),
    expenseId: uuid('expense_id').references(() => expenses.id, {
      onDelete: 'set null',
    }),
    monthlyPayment: moneyAmount('monthly_payment').notNull(),
    currency: currency(),
    remainingInstallments: integer('remaining_installments'),
    asOfMonth: month('as_of_month').notNull(),
    adjusts: text('adjusts').notNull(),
    paidMonth: month('paid_month'),
    paymentPlanAttached: boolean('payment_plan_attached').notNull(),
  },
  (t) => [
    check('loans_currency_check', currencyIn(t.currency)),
    check(
      'loans_adjusts_check',
      sql`${t.adjusts} in ('fixed', 'adjusts', 'unknown')`,
    ),
  ],
);

export const onboardingBaselines = pgTable(
  'onboarding_baselines',
  {
    userId: userId(),
    confirmedAt: instant('confirmed_at').notNull(),
    incomeTotal: moneyAmount('income_total').notNull(),
    essentialTotal: moneyAmount('essential_total').notNull(),
    reducibleMaxTotal: moneyAmount('reducible_max_total').notNull(),
    treatMaxTotal: moneyAmount('treat_max_total').notNull(),
    savingsCapacity: moneyAmount('savings_capacity').notNull(),
    fxUsdArs: moneyAmount('fx_usd_ars'),
    snapshot: jsonb('snapshot')
      .$type<{
        draft: Draft;
        totals: CapacityTotals;
        fxUsdArs?: string;
        cutoverMonth: string;
      }>()
      .notNull(),
    durationSeconds: integer('duration_seconds').notNull(),
  },
  (t) => [unique('onboarding_baselines_user_id_key').on(t.userId)],
);

export const declaredIntents = pgTable('declared_intents', {
  id: id(),
  userId: userId(),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => budgetCategories.id, { onDelete: 'cascade' }),
  estimatedAmount: moneyAmount('estimated_amount').notNull(),
  maxAmount: moneyAmount('max_amount').notNull(),
  difference: moneyAmount('difference').notNull(),
  createdAt: createdAt(),
});
