import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/config/env';
import type { Database, Transaction } from '../src/database/database.types';
import { createOnboardingExtractor } from '../src/onboarding/extractor';
import { OnboardingRepository } from '../src/onboarding/onboarding.repository';
import { OnboardingService } from '../src/onboarding/onboarding.service';
import { FakeExtractor } from '../src/onboarding/testing/fake-extractor';
import {
  budgetCategories,
  cardCommitments,
  creditCards,
  declaredIntents,
  loans,
  onboardingBaselines,
} from '../src/onboarding/onboarding.schema';
import type {
  BaselinePublish,
  Draft,
  InboundMessage,
  SessionState,
} from '../src/onboarding/onboarding.types';
import {
  expenseSources,
  expenses,
  financialProfiles,
  incomes,
} from '../src/profile/profile.schema';
import { ProfileService } from '../src/profile/profile.service';
import { createFixtureDatabase } from './fixture-database';

vi.mock('../src/config/llm.config', async (load) => ({
  ...(await load<typeof import('../src/config/llm.config')>()),
  resolveModel: vi.fn(),
}));

vi.mock('../src/onboarding/extractor', async (load) => ({
  ...(await load<typeof import('../src/onboarding/extractor')>()),
  createOnboardingExtractor: vi.fn(),
}));

function serviceTranscript(tx: Transaction, extractor: FakeExtractor) {
  const db = tx as unknown as Database;
  const userId = `onboarding-service-e2e-${randomUUID()}`;
  const repo = new OnboardingRepository(db);
  vi.mocked(createOnboardingExtractor).mockReturnValue(extractor);
  const service = new OnboardingService(repo, new ConfigService<Env, true>());
  const profile = new ProfileService(db);
  const post = vi
    .fn<(text: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const send = vi
    .fn<(target: string, text: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const forwarded: InboundMessage[] = [];
  const history: string[] = [];
  const turn = async (
    text: string,
    id: string = randomUUID(),
    attachments: InboundMessage['attachments'] = [],
  ) => {
    const message = { text, id, attachments };
    const result = await service.handle(userId, [message], post);
    if (!result.consumed.includes(id)) forwarded.push(message);
    const session = await repo.getSession(userId);
    history.push(
      `${text} → ${session?.stage}/${session?.step}: ${post.mock.calls.at(-1)?.[0] ?? ''}`,
    );
    return result;
  };
  return {
    userId,
    repo,
    service,
    profile,
    post,
    send,
    forwarded,
    history,
    turn,
  };
}

function financialAnswers(withRent: boolean) {
  const fake = new FakeExtractor();
  fake.enqueue('parseIncome', {
    offTopic: false,
    amount: '100000.00',
    label: 'Sueldo',
    currency: 'ARS',
  });
  fake.enqueue(
    'parseCategorySelection',
    { offTopic: false, categories: withRent ? ['Alquiler'] : [] },
    { offTopic: false, categories: [] },
    { offTopic: false, categories: [] },
  );
  if (withRent)
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '30000.00',
      paymentMethod: 'card',
    });
  return fake;
}

function statementAnswer(
  fake: FakeExtractor,
  description: string,
  amount: string,
) {
  fake.enqueue('parseCardStatement', {
    offTopic: false,
    brand: 'visa',
    bank: 'Galicia',
    commitments: [
      {
        kind: 'installment',
        description,
        amount,
        currency: 'ARS',
        dueMonth: month,
        paid: false,
      },
    ],
  });
}

const month = '2026-12-01';

async function expectVisaCommitment(
  tx: Transaction,
  userId: string,
  expected: Partial<typeof cardCommitments.$inferSelect>,
) {
  const card = await tx.query.creditCards.findFirst({
    where: eq(creditCards.userId, userId),
  });
  expect(card).toMatchObject({ brand: 'visa', bank: 'Galicia' });
  expect(
    await tx.query.cardCommitments.findFirst({
      where: eq(cardCommitments.cardId, card!.id),
    }),
  ).toMatchObject(expected);
  return card!;
}

function expectCutover(
  entries: (typeof incomes.$inferSelect | typeof expenses.$inferSelect)[],
) {
  expect(
    entries.find((row) => row.concept === 'Legacy recurring')?.endMonth,
  ).toBe(month);
  expect(entries.find((row) => row.concept === 'Legacy one-off')).toMatchObject(
    {
      endMonth: null,
      amount: '50.00',
      effectiveMonth: '2026-10-01',
    },
  );
}
const draft: Draft = {
  confirmedStages: [1, 2, 3, 4, 5],
  incomes: [
    {
      key: 'salary',
      label: 'Sueldo',
      amount: '100000.00',
      currency: 'ARS',
      isFixed: true,
      frequency: 'monthly',
      kind: 'salary',
    },
    {
      key: 'bonus',
      label: 'Bono',
      amount: '5000.00',
      currency: 'ARS',
      isFixed: false,
      frequency: 'once',
      expectedMonths: [month],
      receivedMonth: month,
    },
  ],
  categories: [
    { key: 'annual', name: 'Expensas', level: 'essential', custom: false },
    { key: 'reduce', name: 'Familia', level: 'reducible', custom: true },
    { key: 'zero', name: 'Gustos', level: 'treat', custom: false },
    { key: 'pending', name: 'Pendiente', level: 'essential', custom: true },
    {
      key: 'loan',
      name: 'Préstamo',
      standardKey: 'loan_payment',
      level: 'essential',
      custom: false,
    },
  ],
  details: [
    {
      categoryKey: 'annual',
      occurrenceAmount: '120.00',
      currency: 'USD',
      frequency: 'annual',
      isFixed: true,
      paymentMethod: 'card',
      cardKey: 'visa',
    },
    {
      categoryKey: 'reduce',
      occurrenceAmount: '1200.00',
      maxAmount: '60.00',
      currency: 'ARS',
      frequency: 'annual',
      isFixed: false,
    },
    {
      categoryKey: 'zero',
      occurrenceAmount: '30.00',
      maxAmount: '0.00',
      currency: 'ARS',
      frequency: 'monthly',
      isFixed: false,
    },
    {
      categoryKey: 'loan',
      occurrenceAmount: '70.00',
      currency: 'ARS',
      frequency: 'monthly',
      isFixed: true,
    },
  ],
  loans: [
    {
      key: 'first-loan',
      categoryKey: 'loan',
      monthlyPayment: '70.00',
      currency: 'ARS',
      asOfMonth: month,
      adjusts: 'fixed',
      paymentPlanAttached: false,
    },
  ],
  cards: [],
  commitments: [],
  matches: [],
};

async function seed(tx: Transaction) {
  const userId = `onboarding-e2e-${randomUUID()}`;
  const repo = new OnboardingRepository(tx);
  const session: SessionState = {
    userId,
    revision: 4,
    path: 'basic',
    stage: 6,
    step: 'confirm',
    mode: 'initial',
    status: 'active',
    startedAt: new Date(month),
    completedAt: null,
    lastInboundAt: null,
    lastPromptAt: null,
    nudgeCount: 0,
    cardsOffer: 'none',
    cardsOfferSentAt: null,
    playlistToken: randomUUID(),
    draft: structuredClone(draft),
  };
  await repo.createSession(session);
  await tx
    .insert(financialProfiles)
    .values({ userId, expensesKnowledge: 'unknown', baseCurrency: 'USD' });
  const legacy = {
    userId,
    sourceKind: 'uncategorized',
    amount: '50.00',
    currency: 'ARS',
    effectiveMonth: '2026-10-01',
  };
  const prior = [
    { ...legacy, concept: 'Legacy recurring', recurring: true },
    { ...legacy, concept: 'Legacy one-off', recurring: false },
  ];
  await tx.insert(incomes).values(prior);
  await tx.insert(expenses).values(prior);
  const input: BaselinePublish = {
    session,
    cutoverMonth: month,
    fxUsdArs: '1000.00',
    durationSeconds: 100,
    finalReply: 'Listo',
    totals: {
      income: '100000.00',
      essential: '10070.00',
      reducibleMax: '60.00',
      treatMax: '0.00',
      capacity: '89870.00',
      pendingCategoryKeys: ['pending'],
    },
  };
  const rows = {
    incomes: () =>
      tx.query.incomes.findMany({ where: eq(incomes.userId, userId) }),
    expenses: () =>
      tx.query.expenses.findMany({ where: eq(expenses.userId, userId) }),
    categories: () =>
      tx.query.budgetCategories.findMany({
        where: eq(budgetCategories.userId, userId),
      }),
    intents: () =>
      tx.query.declaredIntents.findMany({
        where: eq(declaredIntents.userId, userId),
      }),
    loans: () => tx.query.loans.findMany({ where: eq(loans.userId, userId) }),
    baselines: () =>
      tx.query.onboardingBaselines.findMany({
        where: eq(onboardingBaselines.userId, userId),
      }),
    profile: () =>
      tx.query.financialProfiles.findFirst({
        where: eq(financialProfiles.userId, userId),
      }),
  };
  return { repo, input, rows, userId };
}

describe.skipIf(!process.env.DATABASE_URL)(
  'OnboardingRepository on Postgres',
  () => {
    let fixture: Awaited<ReturnType<typeof createFixtureDatabase>>;
    beforeAll(async () => {
      fixture = await createFixtureDatabase(process.env);
    });
    afterAll(async () => {
      await fixture?.pool.end();
    });

    async function withFixture(run: (tx: Transaction) => Promise<void>) {
      const cleanup = new Error('Roll back onboarding fixtures');
      await expect(
        fixture.db.transaction(async (tx) => {
          await run(tx);
          throw cleanup;
        }),
      ).rejects.toBe(cleanup);
    }

    it('drives basic onboarding, consumes a replay, and publishes the cron-offered cards follow-up', async () => {
      await withFixture(async (tx) => {
        const fake = financialAnswers(true);
        const chat = serviceTranscript(tx, fake);
        const {
          userId,
          profile,
          repo,
          service,
          turn,
          history,
          post,
          send,
          forwarded,
        } = chat;
        expect(await profile.getProfile(userId)).toEqual({
          profile: 'missing',
        });
        expect(await service.route(userId)).toBe('onboarding');
        await service.start(userId, { name: 'Ana' }, post);
        for (const text of [
          '1',
          '1',
          '100000, día 5, fijo',
          '1',
          '1',
          '1',
          'Alquiler',
          'ninguna',
          'ninguna',
          '1',
          '30000 con tarjeta',
          'Visa del Galicia',
          '1',
          '1',
        ])
          await turn(text);
        expect(await repo.getSession(userId), history.join('\n')).toMatchObject(
          { stage: 6, step: 'result' },
        );
        expect(await profile.getProfile(userId)).toEqual({
          profile: 'missing',
        });
        fake.choice = 0;
        expect(await turn('Sí', 'final-basic')).toEqual({
          consumed: ['final-basic'],
        });
        fake.choice = undefined;
        expect(await service.route(userId)).toBe('agent');
        expect(
          (await profile.getProfile(userId)).profile,
          history.join('\n'),
        ).toBe('baseline_only');
        const baselines = () =>
          tx.query.onboardingBaselines.findMany({
            where: eq(onboardingBaselines.userId, userId),
          });
        const beforeFollowup = await baselines();
        expect(beforeFollowup).toEqual([
          expect.objectContaining({
            incomeTotal: '100000.00',
            essentialTotal: '30000.00',
            savingsCapacity: '70000.00',
          }),
        ]);
        const expense = await tx.query.expenses.findFirst({
          where: eq(expenses.userId, userId),
        });
        expect(expense).toMatchObject({
          amount: '30000.00',
          sourceKind: 'housing',
          sourceId: null,
          concept: null,
          paymentMethod: 'card',
          cardId: null,
        });
        expect(
          await tx.query.budgetCategories.findFirst({
            where: eq(budgetCategories.userId, userId),
          }),
        ).toMatchObject({
          id: expense?.categoryId,
          name: 'Alquiler o hipoteca',
          standardKey: 'housing',
        });
        const postCount = post.mock.calls.length;
        expect(await turn('Sí', 'final-basic')).toEqual({
          consumed: ['final-basic'],
        });
        expect(post).toHaveBeenCalledTimes(postCount);
        expect(forwarded).toEqual([]);
        expect(await baselines()).toEqual(beforeFollowup);
        expect(
          await tx.query.incomes.findMany({
            where: eq(incomes.userId, userId),
          }),
        ).toHaveLength(1);

        const completedAt = (await repo.getSession(userId))?.completedAt;
        expect(completedAt).toBeInstanceOf(Date);
        const offerAt = completedAt!.getTime() + 24 * 60 * 60 * 1000;
        await service.runCron(new Date(offerAt - 1), send);
        expect(send).not.toHaveBeenCalled();
        await service.runCron(new Date(offerAt), send);
        expect(send).toHaveBeenCalledExactlyOnceWith(
          userId,
          expect.stringContaining(
            '¿Cargamos tus tarjetas? Tené a mano el resumen',
          ),
        );
        expect(await repo.getSession(userId)).toMatchObject({
          cardsOffer: 'sent',
        });
        expect(await service.route(userId)).toBe('onboarding');
        await turn('1');
        expect(await repo.getSession(userId)).toMatchObject({
          mode: 'cards_followup',
          stage: 5,
        });
        statementAnswer(fake, 'Alquiler o hipoteca', '30000.00');
        for (const text of ['resumen', 'Está por pagar', 'No', 'No', '1'])
          await turn(text);
        expect(await repo.getSession(userId), history.join('\n')).toMatchObject(
          { mode: 'initial', status: 'completed', cardsOffer: 'accepted' },
        );
        const card = await expectVisaCommitment(tx, userId, {
          description: 'Alquiler o hipoteca',
          paid: false,
        });
        expect(
          await tx.query.expenses.findFirst({
            where: eq(expenses.userId, userId),
          }),
        ).toMatchObject({ id: expense?.id, cardId: card.id });
        expect(await baselines()).toEqual(beforeFollowup);
        expect(forwarded).toEqual([]);
      });
    });

    it('drives full onboarding through confirmation with a credit card and a linked loan', async () => {
      await withFixture(async (tx) => {
        const fake = financialAnswers(false);
        statementAnswer(fake, 'Compra', '1000.00');
        fake.enqueue('parseLoan', {
          offTopic: false,
          monthlyPayment: '5000.00',
          remainingInstallments: 12,
          adjusts: 'fixed',
        });
        const { userId, repo, service, turn, history, post, forwarded } =
          serviceTranscript(tx, fake);
        await service.start(userId, { name: 'Ana' }, post);
        for (const text of [
          '2',
          '1',
          'ingreso',
          '1',
          '1',
          '1',
          'ninguna',
          'ninguna',
          'ninguna',
          '1',
          '1',
          'resumen',
          'Ya lo pagué',
          'No',
          'Sí',
          'detalle préstamo',
          'Sí',
          'Seguir',
          'No',
          '1',
          '1',
          '1',
        ])
          await turn(text);
        expect(await repo.getSession(userId), history.join('\n')).toMatchObject(
          { path: 'full', status: 'completed' },
        );
        expect(
          await tx.query.onboardingBaselines.findFirst({
            where: eq(onboardingBaselines.userId, userId),
          }),
        ).toMatchObject({
          incomeTotal: '100000.00',
          essentialTotal: '5000.00',
          savingsCapacity: '95000.00',
        });
        await expectVisaCommitment(tx, userId, {
          description: 'Compra',
          amount: '1000.00',
          paid: true,
        });
        const expense = await tx.query.expenses.findFirst({
          where: eq(expenses.userId, userId),
        });
        expect(expense).toMatchObject({
          level: 'essential',
          amount: '5000.00',
          sourceKind: 'loans',
        });
        expect(
          await tx.query.loans.findFirst({ where: eq(loans.userId, userId) }),
        ).toMatchObject({
          expenseId: expense?.id,
          monthlyPayment: '5000.00',
          remainingInstallments: 12,
        });
        expect(forwarded).toEqual([]);
      });
    });

    it('publishes once, cuts over recurring rows, and links cards and new follow-up loans without changing the baseline', async () => {
      await withFixture(async (tx) => {
        const { repo, input, rows, userId } = await seed(tx);
        expect(await repo.publishBaseline(input, 'confirm')).toBe('published');
        expect(await repo.publishBaseline(input, 'confirm')).toBe('already');
        expect(await repo.isProcessed(userId, 'confirm')).toBe(true);
        const outbox = await repo.pendingOutbox(userId);
        expect(outbox.map(({ text }) => text)).toEqual(['Listo']);
        expect(outbox[0].id).toEqual(expect.any(String));
        await repo.markDelivered(userId, [outbox[0].id], new Date());
        expect(await repo.pendingOutbox(userId)).toEqual([]);
        const incomeRows = await rows.incomes();
        const expenseRows = await rows.expenses();
        expectCutover(incomeRows);
        expectCutover(expenseRows);
        expect(incomeRows).toHaveLength(4);
        expect(
          incomeRows.find((row) => row.concept === 'Sueldo'),
        ).toMatchObject({
          recurring: true,
          effectiveMonth: month,
          receivedMonth: null,
        });
        expect(incomeRows.find((row) => row.concept === 'Bono')).toMatchObject({
          recurring: false,
          effectiveMonth: month,
          receivedMonth: month,
        });
        expect(expenseRows).toHaveLength(5);
        const categories = await rows.categories();
        const annual = expenseRows.find(
          (row) => row.sourceKind === 'building_fees',
        );
        expect(annual).toMatchObject({
          amount: '10.00',
          occurrenceAmount: '120.00',
          currency: 'USD',
          cardId: null,
          sourceId: null,
          concept: null,
        });
        const familyCategory = categories.find((row) => row.name === 'Familia');
        const familySource = await tx.query.expenseSources.findFirst({
          where: and(
            eq(expenseSources.userId, userId),
            eq(expenseSources.normalizedName, 'familia'),
          ),
        });
        expect(familySource).toMatchObject({
          name: 'Familia',
          normalizedName: 'familia',
        });
        expect(
          expenseRows.find((row) => row.categoryId === familyCategory?.id),
        ).toMatchObject({
          amount: '60.00',
          estimatedAmount: '100.00',
          sourceKind: 'custom',
          sourceId: familySource?.id,
          concept: null,
        });
        expect(categories).toHaveLength(5);
        expect(
          categories.find((row) => row.name === 'Pendiente')?.pendingAmount,
        ).toBe(true);
        expect(await rows.intents()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ maxAmount: '0.00' }),
            expect.objectContaining({ maxAmount: '60.00' }),
          ]),
        );
        expect(await rows.loans()).toEqual([
          expect.objectContaining({
            expenseId: expenseRows.find((row) => row.sourceKind === 'loans')
              ?.id,
          }),
        ]);
        const baseline = await rows.baselines();
        expect(baseline).toEqual([
          expect.objectContaining({
            savingsCapacity: '89870.00',
          }),
        ]);
        expect(baseline[0].snapshot).toMatchObject({
          draft,
          totals: input.totals,
        });
        expect(await rows.profile()).toMatchObject({
          baseCurrency: 'ARS',
          expensesKnowledge: 'known',
          onboardingCompleted: true,
          plannedMonthlyContribution: '89870.00',
        });

        const completed = (await repo.getSession(userId))!;
        const followup = { ...completed, mode: 'cards_followup' as const };
        followup.draft.cards.push({
          key: 'visa',
          brand: 'visa',
          bank: 'Banco',
          ...{ userId: 'victim', id: randomUUID() },
        });
        followup.draft.commitments.push({
          cardKey: 'visa',
          kind: 'installment',
          description: 'Compra',
          amount: '80.00',
          currency: 'ARS',
          paid: false,
          dueMonth: month,
          ...{ cardId: randomUUID(), id: 'not-a-uuid' },
        });
        followup.draft.categories.push({
          key: 'second-loan',
          name: 'Segundo préstamo',
          level: 'essential',
          custom: true,
        });
        followup.draft.details.push({
          categoryKey: 'second-loan',
          occurrenceAmount: '80.00',
          currency: 'ARS',
          frequency: 'monthly',
          isFixed: true,
        });
        followup.draft.loans.push({
          key: 'second-loan',
          categoryKey: 'second-loan',
          monthlyPayment: '80.00',
          currency: 'ARS',
          asOfMonth: month,
          adjusts: 'fixed',
          paymentPlanAttached: false,
          ...{ userId: 'victim', id: 'not-a-uuid', expenseId: randomUUID() },
        });
        const pending = (await rows.categories()).find(
          (row) => row.name === 'Pendiente',
        );
        expect(pending).toMatchObject({ pendingAmount: true });
        followup.draft.loans.push({
          key: 'pending-loan',
          categoryKey: 'pending',
          monthlyPayment: '25.00',
          currency: 'ARS',
          asOfMonth: month,
          adjusts: 'fixed',
          paymentPlanAttached: false,
        });
        expect(
          await repo.publishCards(followup, 'Tarjeta guardada', 'cards'),
        ).toBe(true);
        const cards = await tx.query.creditCards.findMany({
          where: eq(creditCards.userId, userId),
        });
        expect(cards).toHaveLength(1);
        expect(cards[0].id).not.toBe(
          (followup.draft.cards[0] as { id?: string }).id,
        );
        expect(
          await tx.query.cardCommitments.findMany({
            where: eq(cardCommitments.cardId, cards[0].id),
          }),
        ).toHaveLength(1);
        const after = await rows.expenses();
        expect(after.find((row) => row.id === annual!.id)?.cardId).toBe(
          cards[0].id,
        );
        const installmentCategory = (await rows.categories()).find(
          (row) => row.name === 'Segundo préstamo',
        );
        const installment = after.find(
          (row) => row.categoryId === installmentCategory?.id,
        );
        expect(installment).toMatchObject({
          amount: '80.00',
          effectiveMonth: month,
        });
        expect(await rows.loans()).toHaveLength(3);
        expect(
          (await rows.categories()).filter((row) => row.name === 'Pendiente'),
        ).toEqual([
          expect.objectContaining({ id: pending!.id, pendingAmount: false }),
        ]);
        const pendingExpense = after.find(
          (row) => row.categoryId === pending!.id,
        );
        expect(pendingExpense).toMatchObject({ amount: '25.00' });
        expect(
          (await rows.loans()).find((row) => row.monthlyPayment === '25.00')
            ?.expenseId,
        ).toBe(pendingExpense?.id);
        expect(
          (await rows.loans()).find((row) => row.monthlyPayment === '80.00')
            ?.expenseId,
        ).toBe(installment?.id);
        expect(await rows.baselines()).toEqual(baseline);
        expect(await repo.isProcessed(userId, 'cards')).toBe(true);
      });
    });

    it('rolls back cutover, new rows, and session completion on an expense constraint failure', async () => {
      await withFixture(async (tx) => {
        const { repo, input, rows, userId } = await seed(tx);
        input.session.draft.details[1].maxAmount = '-1.00';
        await expect(repo.publishBaseline(input, 'confirm')).rejects.toThrow();
        for (const entries of [await rows.incomes(), await rows.expenses()]) {
          expect(entries).toHaveLength(2);
          expect(entries.every((row) => row.endMonth === null)).toBe(true);
        }
        expect(await rows.categories()).toEqual([]);
        expect(
          await tx.query.expenseSources.findMany({
            where: eq(expenseSources.userId, userId),
          }),
        ).toEqual([]);
        expect(await rows.intents()).toEqual([]);
        expect(await rows.loans()).toEqual([]);
        expect(await rows.baselines()).toEqual([]);
        expect(await rows.profile()).toMatchObject({
          expensesKnowledge: 'unknown',
          baseCurrency: 'USD',
          onboardingCompleted: false,
          plannedMonthlyContribution: null,
        });
        expect(await repo.getSession(userId)).toMatchObject({
          status: 'active',
          revision: 4,
        });
        expect(await repo.isProcessed(userId, 'confirm')).toBe(false);
        expect(await repo.pendingOutbox(userId)).toEqual([]);
      });
    });
  },
);
