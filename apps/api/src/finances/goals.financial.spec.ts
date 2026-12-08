import { expect, it } from 'vitest';
import { getMonthlyFinancialSummary } from './goals.financial';

it('excludes recurring income from its end month onward without excluding one-off income', () => {
  const plan = {
    incomes: [
      {
        amount: '100.00',
        currency: 'ARS',
        recurring: true,
        effectiveMonth: '2026-01-01',
        endMonth: '2026-03-01',
      },
      {
        amount: '40.00',
        currency: 'ARS',
        recurring: false,
        effectiveMonth: '2026-03-01',
      },
    ],
    expenses: [],
  };
  expect(getMonthlyFinancialSummary(plan, '2026-02').income.amount).toBe(
    '100.00',
  );
  expect(getMonthlyFinancialSummary(plan, '2026-03').income.amount).toBe(
    '40.00',
  );
  expect(getMonthlyFinancialSummary(plan, '2026-04').income.amount).toBe(
    '0.00',
  );
});
