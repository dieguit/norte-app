export function numberedOptions(options: string[]): string {
  return options.map((option, index) => `${index + 1}) ${option}`).join('\n');
}

export function normalizeOption(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function matchOption(
  input: string,
  options: string[],
): number | undefined {
  const normalized = normalizeOption(input);
  const index = options.findIndex((option, position) => {
    const number = String(position + 1);
    const label = normalizeOption(option);
    return (
      normalized === number ||
      normalized === label ||
      normalized === `${number} ${label}`
    );
  });
  return index >= 0 ? index : undefined;
}
