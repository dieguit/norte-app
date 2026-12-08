import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../database/database.types';
import { expenses, incomes } from '../profile/profile.schema';
import { OnboardingRepository } from './onboarding.repository';
import {
  budgetCategories,
  declaredIntents,
  onboardingBaselines,
  onboardingSessions,
} from './onboarding.schema';
import type { BaselinePublish, SessionState } from './onboarding.types';

const month = '2026-12-01';
const session: SessionState = {
  userId: 'u',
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
  playlistToken: '78f044e3-4793-4ec7-99f5-9ea73f4d4222',
  draft: {
    confirmedStages: [],
    incomes: [],
    cards: [],
    commitments: [],
    matches: [],
    loans: [],
    categories: [
      {
        key: 'insurance',
        name: 'Seguros',
        custom: false,
        level: 'essential',
      },
      { key: 'travel', name: 'Familia', custom: true, level: 'reducible' },
    ],
    details: [
      {
        categoryKey: 'insurance',
        currency: 'USD',
        occurrenceAmount: '120.00',
        frequency: 'annual',
        isFixed: true,
      },
      {
        categoryKey: 'travel',
        currency: 'ARS',
        occurrenceAmount: '1200.00',
        maxAmount: '60.00',
        frequency: 'annual',
        isFixed: false,
      },
    ],
  },
};
const publish: BaselinePublish = {
  session,
  cutoverMonth: month,
  fxUsdArs: '1000.00',
  durationSeconds: 300,
  finalReply: 'Listo',
  totals: {
    income: '0.00',
    essential: '10000.00',
    reducibleMax: '60.00',
    treatMax: '0.00',
    capacity: '-10060.00',
    pendingCategoryKeys: [],
  },
};

function mockRepository(revision = session.revision) {
  const where = vi
    .fn<(predicate: SQL) => { returning: () => Promise<unknown[]> }>()
    .mockReturnValue({ returning: vi.fn().mockResolvedValue([]) });
  const set = vi
    .fn<
      (values: {
        status?: string;
        revision?: number;
        processedMessageIds?: SQL;
      }) => { where: typeof where }
    >()
    .mockReturnValue({ where });
  const values = vi
    .fn<
      (values: unknown) => {
        onConflictDoUpdate: () => void;
        onConflictDoNothing: () => void;
        returning: () => Promise<{ id: string }[]>;
      }
    >()
    .mockImplementation(() => ({
      onConflictDoUpdate: vi.fn(),
      onConflictDoNothing: vi.fn(),
      returning: vi.fn().mockResolvedValue([{ id: 'id' }]),
    }));
  const findFirst = vi.fn();
  const tx = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          for: vi.fn().mockResolvedValue([{ ...session, revision }]),
        }),
      }),
    }),
    query: {
      onboardingBaselines: { findFirst },
      expenseSources: {
        findFirst: vi.fn().mockResolvedValue({ id: 'family-source' }),
      },
    },
    insert: vi
      .fn<(table: unknown) => { values: typeof values }>()
      .mockReturnValue({ values }),
    update: vi.fn().mockReturnValue({ set }),
  };
  const db = {
    ...tx,
    transaction: vi.fn((fn: (executor: typeof tx) => unknown) => fn(tx)),
  };
  return {
    repo: new OnboardingRepository(db as unknown as Database),
    tx,
    findFirst,
    values,
    set,
    where,
  };
}

describe('OnboardingRepository', () => {
  it.each(['once', 'semiannual'] as const)(
    'refuses %s income without expected months',
    async (frequency) => {
      const { repo, tx } = mockRepository();
      const draft = {
        ...session.draft,
        incomes: [
          {
            key: 'missing-month',
            label: 'Bono',
            currency: 'ARS' as const,
            amount: '100.00',
            isFixed: false,
            frequency,
          },
        ],
      };
      await expect(
        repo.publishBaseline({ ...publish, session: { ...session, draft } }),
      ).rejects.toThrow('Non-monthly income requires expected months');
      expect(tx.insert).not.toHaveBeenCalledWith(onboardingBaselines);
    },
  );
  it('returns false on a save conflict and uses the expected revision', async () => {
    const { repo, where, set } = mockRepository();
    expect(
      await repo.saveSession(3, session, { outbox: [], processedIds: [] }),
    ).toBe(false);
    expect(set.mock.calls[0][0]).toMatchObject({ revision: 4 });
    expect(new PgDialect().sqlToQuery(where.mock.calls[0][0]).params).toEqual([
      'u',
      3,
    ]);
  });

  it('publishes monthly plan amounts, keeping annual occurrences and monthly maxima distinct', async () => {
    const { repo, tx, values, set } = mockRepository();
    expect(await repo.publishBaseline(publish, 'message-4')).toBe('published');
    const inserted = (table: unknown) =>
      tx.insert.mock.calls.flatMap(([t], i) =>
        t === table ? [values.mock.calls[i][0]] : [],
      );
    expect(inserted(expenses)).toEqual([
      expect.objectContaining({
        currency: 'USD',
        amount: '10.00',
        occurrenceAmount: '120.00',
        frequency: 'annual',
        sourceKind: 'insurance',
        sourceId: null,
        concept: null,
      }),
      expect.objectContaining({
        amount: '60.00',
        estimatedAmount: '100.00',
        recurring: true,
        sourceKind: 'custom',
        sourceId: 'family-source',
        concept: null,
      }),
    ]);
    expect(inserted(declaredIntents)).toEqual([
      expect.objectContaining({
        maxAmount: '60.00',
        estimatedAmount: '100.00',
        difference: '40.00',
      }),
    ]);
    const [baseline] = inserted(
      onboardingBaselines,
    ) as (typeof onboardingBaselines.$inferInsert)[];
    expect(baseline?.snapshot.draft).toEqual(session.draft);
    expect(baseline?.snapshot.draft).not.toBe(session.draft);
    const completed = set.mock.calls.find(
      ([row]) => row.status === 'completed',
    )![0];
    expect(completed.revision).toBe(5);
    expect(
      new PgDialect().sqlToQuery(completed.processedMessageIds!).params,
    ).toContain('{"message-4"}');
  });

  it('cuts over only the user’s still-running recurring rows, before publishing new ones', async () => {
    const { repo, tx, where } = mockRepository();
    await repo.publishBaseline(publish);
    expect(tx.update.mock.calls.slice(0, 2)).toEqual([[incomes], [expenses]]);
    for (const [predicate] of where.mock.calls.slice(0, 2)) {
      const query = new PgDialect().sqlToQuery(predicate);
      expect(query.sql).toMatch(
        /"user_id" = \$1 and .*"recurring" = \$2 and \(.*"end_month" is null or .*"end_month" > \$3\)/,
      );
      expect(query.params).toEqual(['u', true, month]);
    }
    expect(tx.update.mock.invocationCallOrder[1]).toBeLessThan(
      tx.insert.mock.invocationCallOrder[
        tx.insert.mock.calls.findIndex(([table]) => table === expenses)
      ],
    );
  });

  it('keeps the category and intent for a zero monthly max without inserting an expense', async () => {
    const { repo, tx, values } = mockRepository();
    const name = 'ñ'.repeat(121);
    const draft = {
      ...session.draft,
      categories: [{ ...session.draft.categories[1], name }],
      details: [{ ...session.draft.details[1], maxAmount: '0.00' }],
    };
    expect(
      await repo.publishBaseline({
        ...publish,
        session: { ...session, draft },
      }),
    ).toBe('published');
    expect(tx.insert).not.toHaveBeenCalledWith(expenses);
    const categoryIndex = tx.insert.mock.calls.findIndex(
      ([table]) => table === budgetCategories,
    );
    expect(values.mock.calls[categoryIndex][0]).toMatchObject({
      name: 'ñ'.repeat(120),
      pendingAmount: false,
    });
    const intentIndex = tx.insert.mock.calls.findIndex(
      ([table]) => table === declaredIntents,
    );
    expect(values.mock.calls[intentIndex][0]).toMatchObject({
      estimatedAmount: '100.00',
      maxAmount: '0.00',
      difference: '100.00',
    });
  });

  it('does not write on either publish revision conflict', async () => {
    const { repo, tx, findFirst } = mockRepository(5);
    expect(await repo.publishBaseline(publish)).toBe('conflict');
    expect(await repo.publishCards(session, 'Listo')).toBe(false);
    findFirst.mockResolvedValue({ userId: 'u' });
    expect(await repo.publishBaseline(publish)).toBe('already');
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('handles a duplicate-baseline race without swallowing other unique violations', async () => {
    const { repo, tx } = mockRepository();
    const insert = tx.insert.getMockImplementation()!;
    const error = {
      code: '23505',
      constraint: 'onboarding_baselines_user_id_key',
    };
    tx.insert.mockImplementation((table) => {
      if (table === onboardingBaselines)
        throw new Error('query failed', { cause: error });
      return insert(table);
    });
    expect(await repo.publishBaseline(publish)).toBe('already');
    expect(tx.update).not.toHaveBeenCalledWith(onboardingSessions);
    error.constraint = 'other_unique';
    await expect(repo.publishBaseline(publish)).rejects.toThrow('query failed');
  });
});
