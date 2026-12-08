import { describe, expect, it } from 'vitest';
import { matchOption, numberedOptions, normalizeOption } from './options';

describe('numbered options', () => {
  it('renders and matches number or accent/emoji-insensitive label', () => {
    expect(numberedOptions(['Lo básico ahora', 'Todo hoy'])).toBe(
      '1) Lo básico ahora\n2) Todo hoy',
    );
    expect(matchOption('1)', ['Ahora', 'Más tarde'])).toBe(0);
    expect(matchOption('2) Más tarde', ['Ahora', 'Más tarde'])).toBe(1);
    expect(matchOption('1 café 3500', ['Ahora', 'Más tarde'])).toBeUndefined();
    expect(matchOption('MAS TARDE 🌙', ['Ahora', 'Más tarde'])).toBe(1);
    expect(normalizeOption('Sí ✅')).toBe('si');
  });
});
