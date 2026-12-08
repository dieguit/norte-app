import type { SessionState } from '../onboarding.types';
import { numberedOptions } from '../options';
import { categoryRounds } from './copy';

export function renderStage3(session: SessionState): string {
  const round = Number(session.step.match(/\d/)?.[0] ?? 1);
  return `Ronda ${round}: elegí las categorías que tengas con sus números. Si falta alguna, escribila.\n${numberedOptions([...categoryRounds[Math.min(2, Math.max(0, round - 1))]])}`;
}

import { randomUUID } from 'node:crypto';
import type { DraftCategory } from '../onboarding.types';
import { normalizeOption } from '../options';
import type { StageContext } from './shared';

function selectedCategory(item: unknown, list: readonly string[]) {
  const value = typeof item === 'number' ? list[item - 1] : String(item);
  if (!value) return;
  const standard = list.find(
    (label) => normalizeOption(label) === normalizeOption(value),
  );
  const name = standard ?? value.trim();
  return { name, custom: !standard };
}

function addSelectedCategories(
  ctx: StageContext,
  selected: unknown[],
  round: number,
  list: readonly string[],
) {
  const { next, scratch } = ctx;
  for (const item of selected) {
    const selected = selectedCategory(item, list);
    if (!selected) continue;
    const { name, custom } = selected;
    const previousCategories = scratch(next).previousCategories as
      DraftCategory[] | undefined;
    const previous = previousCategories?.find(
      (category) => normalizeOption(category.name) === normalizeOption(name),
    );
    if (
      name &&
      !next.draft.categories.some(
        (category) => normalizeOption(category.name) === normalizeOption(name),
      )
    )
      next.draft.categories.push({
        key: previous?.key ?? randomUUID(),
        name,
        level: (['essential', 'reducible', 'treat'] as const)[round - 1],
        custom,
        ...(previous?.standardKey ? { standardKey: previous.standardKey } : {}),
      });
  }
}

async function handleRound(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    result,
    offTopic,
    stagePrompt,
    scratch,
    summaries,
  } = ctx;
  if (next.stage === 3) {
    const parsedRound = Number(next.step.slice(-1));
    const round =
      Number.isInteger(parsedRound) && parsedRound >= 1 && parsedRound <= 3
        ? parsedRound
        : 1;
    const x = await deps.extractor.parseCategorySelection(input);
    if (x.offTopic) return result(session, [offTopic(session)]);
    const selected = Array.isArray(x.categories) ? x.categories : [];
    const list = categoryRounds[round - 1];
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
}

export function onCategoriesInput(ctx: StageContext) {
  return ctx.next.stage === 3 ? handleRound(ctx) : undefined;
}
