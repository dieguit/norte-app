import { describe, expect, it } from 'vitest';
import { calculateCapacity } from './capacity';
import type { Draft } from './onboarding.types';

const draft: Draft = {
  confirmedStages: [],
  incomes: [
    {
      key: 'salary',
      label: 'Sueldo',
      amount: '100.00',
      currency: 'USD',
      isFixed: true,
      frequency: 'monthly',
    },
    {
      key: 'bonus',
      label: 'Aguinaldo',
      amount: '1000.00',
      currency: 'ARS',
      isFixed: false,
      frequency: 'semiannual',
      expectedMonths: ['2026-12-01'],
    },
  ],
  categories: [
    { key: 'rent', name: 'Alquiler', level: 'essential', custom: false },
    { key: 'food', name: 'Súper', level: 'reducible', custom: false },
    { key: 'pending', name: 'Otro', level: 'treat', custom: true },
  ],
  details: [
    {
      categoryKey: 'rent',
      occurrenceAmount: '120.00',
      currency: 'ARS',
      frequency: 'annual',
      isFixed: true,
    },
    {
      categoryKey: 'food',
      occurrenceAmount: '200.00',
      maxAmount: '150.00',
      currency: 'ARS',
      frequency: 'monthly',
      isFixed: false,
    },
  ],
  cards: [],
  commitments: [],
  matches: [],
  loans: [],
};

describe('capacity', () => {
  it('converts monthly USD, normalizes essential frequency, keeps monthly max, excludes bonus, lists pending', () => {
    expect(calculateCapacity(draft, '1000.00')).toEqual({
      income: '100000.00',
      essential: '10.00',
      reducibleMax: '150.00',
      treatMax: '0.00',
      capacity: '99840.00',
      pendingCategoryKeys: ['pending'],
    });
  });
});
