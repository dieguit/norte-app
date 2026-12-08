import { describe, expect, it } from 'vitest';
import { statementCandidates } from './card-matching';

describe('statementCandidates', () => {
  it('matches only card-paid details for the same card by amount or normalized name', () => {
    const categories = [
      {
        key: 'a',
        name: 'Súper y almacén',
        level: 'reducible' as const,
        custom: false,
      },
      {
        key: 'b',
        name: 'Farmacia',
        level: 'reducible' as const,
        custom: false,
      },
    ];
    const details = [
      {
        categoryKey: 'a',
        occurrenceAmount: '1000',
        currency: 'ARS' as const,
        frequency: 'monthly' as const,
        isFixed: false,
        paymentMethod: 'card' as const,
        cardKey: 'visa',
      },
      {
        categoryKey: 'b',
        occurrenceAmount: '500',
        currency: 'ARS' as const,
        frequency: 'monthly' as const,
        isFixed: false,
        paymentMethod: 'transfer' as const,
        cardKey: 'visa',
      },
    ];
    const line = {
      cardKey: 'visa',
      kind: 'installment' as const,
      description: 'Compra',
      amount: '1090',
      currency: 'ARS' as const,
      dueMonth: '2026-12-01',
      paid: false,
    };
    expect(
      statementCandidates(line, categories, details).map((item) => item.key),
    ).toEqual(['a']);
    expect(
      statementCandidates({ ...line, amount: '1500' }, categories, details),
    ).toEqual([]);
    expect(
      statementCandidates(
        { ...line, description: 'super y almacen', amount: '1500' },
        categories,
        details,
      ).map((item) => item.key),
    ).toEqual(['a']);
    expect(
      statementCandidates(
        { ...line, currency: 'USD', description: 'Compra', amount: '1000' },
        categories,
        details,
      ),
    ).toEqual([]);
  });
});
