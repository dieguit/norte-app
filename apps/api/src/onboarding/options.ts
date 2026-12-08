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
  const number = normalized.match(/^(\d+)(?:\s|$)/)?.[1];
  if (number) {
    const index = Number(number) - 1;
    return index >= 0 && index < options.length ? index : undefined;
  }
  return options.findIndex(
    (option) => normalizeOption(option) === normalized,
  ) >= 0
    ? options.findIndex((option) => normalizeOption(option) === normalized)
    : undefined;
}
