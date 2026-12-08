import { randomUUID } from 'node:crypto';
import type { DraftCategory, SessionState } from '../onboarding.types';
import { normalizeOption } from '../options';
import { categoryRound, categoryRounds, findCategoryOption } from './copy';
import type { StageContext } from './shared';

export function renderStage3(session: SessionState): string {
  const round = Number(session.step.match(/\d/)?.[0] ?? 1);
  return categoryRound(Math.min(2, Math.max(0, round - 1)));
}

function categoryQuantifier(text: string) {
  const value = normalizeOption(text);
  if (/^(todas|todos|todas las anteriores|todos los anteriores)$/.test(value))
    return 'all';
  if (/^(ninguna|ninguno|no)$/.test(value)) return 'none';
}

function selectedCategory(
  item: unknown,
  list: (typeof categoryRounds)[number],
) {
  if (typeof item !== 'number' && typeof item !== 'string') return;
  const value = String(item).trim();
  if (!value || categoryQuantifier(value)) return;
  if (typeof item === 'number' || /^\d+$/.test(value))
    return list[Number(value) - 1];
  return findCategoryOption(value) ?? ([undefined, value] as const);
}

function addSelectedCategories(
  ctx: StageContext,
  selected: unknown[],
  round: number,
  list: (typeof categoryRounds)[number],
) {
  const { next, scratch } = ctx;
  const previousCategories = scratch(next).previousCategories as
    DraftCategory[] | undefined;
  for (const item of selected) {
    const selection = selectedCategory(item, list);
    if (!selection) continue;
    const [standardKey, name] = selection;
    const normalized = normalizeOption(name);
    if (
      next.draft.categories.some(
        (category) => normalizeOption(category.name) === normalized,
      )
    )
      continue;
    const previous = previousCategories?.find(
      (category) => normalizeOption(category.name) === normalized,
    );
    next.draft.categories.push({
      key: previous?.key ?? randomUUID(),
      name,
      level: (['essential', 'reducible', 'treat'] as const)[round - 1],
      custom: !standardKey,
      ...(standardKey ? { standardKey } : {}),
    });
  }
}

async function selectRound(
  { deps, input }: StageContext,
  list: (typeof categoryRounds)[number],
) {
  const quantifier = categoryQuantifier(input);
  if (quantifier === 'all') return list.map(([, label]) => label);
  if (quantifier === 'none') return [];

  const parsed = await deps.extractor.parseCategorySelection(input);
  if (parsed.offTopic) return;
  const selected: unknown[] = Array.isArray(parsed.categories)
    ? parsed.categories
    : [];
  if (
    selected.some(
      (item) => typeof item === 'string' && categoryQuantifier(item) === 'all',
    )
  )
    return [...list.map(([, label]) => label), ...selected];
  return selected;
}

async function handleRound(ctx: StageContext) {
  const { session, next, result, offTopic, stagePrompt, scratch, summaries } =
    ctx;
  const parsedRound = Number(next.step.slice(-1));
  const round = categoryRounds[parsedRound - 1] ? parsedRound : 1;
  const list = categoryRounds[round - 1];
  const selected = await selectRound(ctx, list);
  if (!selected) return result(session, offTopic(session));
  addSelectedCategories(ctx, selected, round, list);
  if (round < 3) {
    next.step = `round${round + 1}`;
    return result(next, [stagePrompt(next)]);
  }
  const retained = new Set(next.draft.categories.map((item) => item.key));
  next.draft.details = next.draft.details.filter((item) =>
    retained.has(item.categoryKey),
  );
  scratch(next).previousCategories = undefined;
  next.step = 'confirm_stage';
  return result(next, [summaries[3](next)]);
}

export function onCategoriesInput(ctx: StageContext) {
  return ctx.next.stage === 3 ? handleRound(ctx) : undefined;
}
