import { describe, expect, it } from 'vitest';
import { correctionEdits, parseAmount, parseMonth } from '../extractor';

describe('onboarding extractor sanitizers', () => {
  it.each([
    ['1.200.000', '1200000.00'],
    ['1,5 M', '1500000.00'],
    ['85 mil', '85000.00'],
    ['5 palos por mes', '5000000.00'],
    ['5000000 온.Value}', '5000000.00'],
    ['0', undefined],
    ['', undefined],
  ])('parses amount %s', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it('keeps only valid first-of-month dates', () => {
    expect(parseMonth('2026-02-01')).toBe('2026-02-01');
    expect(parseMonth('2026-13-01')).toBeUndefined();
    expect(parseMonth('2026-02-02')).toBeUndefined();
  });

  it('requires an identified target and key for corrections', () => {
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
  });
});
