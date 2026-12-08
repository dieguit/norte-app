import { describe, expect, it } from 'vitest';
import { correctionEdits, money, month } from '../extractor';

describe('onboarding extraction schemas', () => {
  it('accepts only positive decimal money strings', () => {
    expect(money.safeParse('12.50').success).toBe(true);
    expect(money.safeParse('0').success).toBe(false);
    expect(money.safeParse('-1.00').success).toBe(false);
    expect(money.safeParse('1,25').success).toBe(false);
  });

  it('accepts only real first-of-month dates', () => {
    expect(month.safeParse('2026-02-01').success).toBe(true);
    expect(month.safeParse('2026-13-01').success).toBe(false);
    expect(month.safeParse('2026-02-02').success).toBe(false);
  });

  it('requires an identified target and positive amounts for corrections', () => {
    expect(
      correctionEdits.safeParse([
        { target: 'income', key: 'server-key', changes: { amount: '1.00' } },
      ]).success,
    ).toBe(true);
    expect(
      correctionEdits.safeParse([
        { target: 'income', changes: { amount: '1.00' } },
      ]).success,
    ).toBe(false);
    expect(
      correctionEdits.safeParse([
        { target: 'income', key: 'server-key', changes: { amount: '0' } },
      ]).success,
    ).toBe(false);
  });
});
