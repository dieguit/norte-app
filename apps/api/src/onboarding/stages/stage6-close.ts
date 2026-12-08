import type { SessionState } from '../onboarding.types';
import { normalizeOption, numberedOptions } from '../options';

export function renderStage6(session: SessionState): string {
  const totals = session.draft.preview?.totals;
  if (session.step === 'missing') return '¿Qué te falta sumar?';
  if (session.step === 'deficit')
    return `Ojo: con lo que cargaste, sale más de lo que entra (${totals?.capacity ?? '0'} por mes). ¿Falta algún ingreso o algún gasto quedó alto?\n${numberedOptions(['Revisar ingresos', 'Revisar gastos', 'Es así'])}`;
  if (session.step === 'adjust')
    return `¿Qué etapa querés ajustar?\n${numberedOptions(['Ingresos', 'Categorías', 'Gastos', 'Tarjetas y préstamos'])}`;
  if (session.step === 'confirm' || session.step === 'result')
    return `Esta es tu foto de hoy 📸 Entra: ${totals?.income}. 🔒 ${totals?.essential} · 🔽 ${totals?.reducibleMax} · ✂️ ${totals?.treatMax}. Te quedan ${totals?.capacity} por mes para tus objetivos. ¿La tomamos como tu punto de partida?\n1) Sí, es mi punto de partida\n2) Quiero ajustar algo`;
  return 'Antes de cerrar: ¿seguro que no te olvidaste de nada? Pensá también en compromisos anuales.\n1) Está todo\n2) Me falta algo';
}

import { randomUUID } from 'node:crypto';
import BigNumber from 'bignumber.js';
import type { DraftCategory } from '../onboarding.types';
import { calculateCapacity } from '../capacity';
import type { StageContext } from './shared';

function beginIncomeEdit(ctx: StageContext) {
  const { next, scratch } = ctx;
  const income = next.draft.incomes[0];
  scratch(next).editingIncomeKey = income?.key;
  scratch(next).pendingIncome = income ? [income] : undefined;
  scratch(next).pendingIncomeIndex = 0;
}

function beginExpenseEdit(ctx: StageContext) {
  const { next, scratch } = ctx;
  const category = next.draft.categories[0];
  scratch(next).editingDetailKey = category?.key;
  scratch(next).detailIndex = 0;
  const detail = next.draft.details.find(
    (item) => item.categoryKey === category?.key,
  );
  scratch(next).detail = detail
    ? { ...detail, amount: detail.occurrenceAmount }
    : undefined;
}

async function previewCapacity(ctx: StageContext) {
  const { session, next, deps, result, stagePrompt } = ctx;
  const hasUsd = [...next.draft.incomes, ...next.draft.details].some(
    (item) => item.currency === 'USD',
  );
  const fx = hasUsd ? await deps.fx.usdArs() : undefined;
  if (hasUsd && !fx)
    return result(session, [
      'Ahora no podemos obtener la cotización del dólar. Probemos más tarde.',
    ]);
  const totals = calculateCapacity(next.draft, fx ?? undefined);
  next.draft.preview = {
    revision: session.revision,
    ...(fx ? { fxUsdArs: fx } : {}),
    totals,
  };
  next.step = new BigNumber(totals.capacity).isNegative()
    ? 'deficit'
    : 'result';
  return result(next, [stagePrompt(next)]);
}

async function handleMissingCheck(ctx: StageContext) {
  const { session, next, input, deps, result, stagePrompt, offTopic, choice } =
    ctx;
  if (next.step !== 'missing_check') return;
  const selected = await choice(
    input,
    ['Está todo', 'Me falta algo'],
    deps.extractor,
  );
  if (selected === 1) {
    next.step = 'missing';
    return result(next, [stagePrompt(next)]);
  }
  if (selected !== 0) return result(session, [offTopic(session)]);
  return previewCapacity(ctx);
}

async function handleMissing(ctx: StageContext) {
  const { session, next, input, deps, result, scratch, stagePrompt, offTopic } =
    ctx;
  if (next.step === 'missing') {
    const x = await deps.extractor.parseMissingItem(input);
    if (x.offTopic) return result(session, [offTopic(session)]);
    if (x.name) {
      if (typeof x.name !== 'string') {
        next.step = 'missing_check';
        return result(next, [stagePrompt(next)]);
      }
      const name = x.name;
      // A missing item matching an existing category edits it; a duplicate name would fail the unique index at publish.
      let index = next.draft.categories.findIndex(
        (item) => normalizeOption(item.name) === normalizeOption(name),
      );
      if (index < 0) {
        const category: DraftCategory = {
          key: randomUUID(),
          name,
          level: (x.level as DraftCategory['level']) ?? 'essential',
          custom: true,
        };
        index = next.draft.categories.push(category) - 1;
      }
      scratch(next).returnToStage6 = true;
      next.stage = 4;
      next.step = 'detail';
      scratch(next).detailIndex = index;
      return result(next, [stagePrompt(next)]);
    }
    next.step = 'missing_check';
    return result(next, [stagePrompt(next)]);
  }
}

async function handleDeficit(ctx: StageContext) {
  const { session, next, input, deps, result, stagePrompt, offTopic, choice } =
    ctx;
  if (next.step === 'deficit') {
    const selected = await choice(
      input,
      ['Revisar ingresos', 'Revisar gastos', 'Es así'],
      deps.extractor,
    );
    if (selected === 0) openIncomeEdit(ctx);
    else if (selected === 1) openExpenseEdit(ctx);
    else if (selected === 2) next.step = 'result';
    else return result(session, [offTopic(session)]);
    return result(next, [stagePrompt(next)]);
  }
}

function openIncomeEdit(ctx: StageContext) {
  ctx.next.stage = 2;
  ctx.next.step = 'income';
  beginIncomeEdit(ctx);
}

function openExpenseEdit(ctx: StageContext) {
  ctx.next.stage = 4;
  ctx.next.step = 'detail';
  beginExpenseEdit(ctx);
}

function openCategoryEdit(ctx: StageContext) {
  const { next, scratch } = ctx;
  next.stage = 3;
  next.step = 'round1';
  scratch(next).previousCategories = next.draft.categories;
  next.draft.categories = [];
}

function openCardEdit({ next }: StageContext) {
  next.stage = 5;
  next.step = 'card';
}

async function handleClose(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    result,
    event,
    stagePrompt,
    offTopic,
    choice,
  } = ctx;
  if (next.step === 'result' || next.step === 'confirm') {
    const selected = await choice(
      input,
      ['Sí, es mi punto de partida', 'Quiero ajustar algo'],
      deps.extractor,
    );
    if (selected === 1) {
      next.step = 'adjust';
      return result(next, [stagePrompt(next)]);
    }
    if (selected !== 0) return result(session, [offTopic(session)]);
    if (next.draft.preview?.revision !== session.revision) {
      const fx = next.draft.preview?.fxUsdArs;
      next.draft.preview = {
        revision: session.revision,
        ...(fx ? { fxUsdArs: fx } : {}),
        totals: calculateCapacity(next.draft, fx),
      };
    }
    const totals = next.draft.preview.totals;
    next.status = 'completed';
    next.completedAt = deps.now;
    return result(
      next,
      [
        `¡Listo tu punto de partida! 🧭 Ya podés ver todo en tu tablero: {{DASHBOARD_URL}} ¿Para qué querés usar esos ${totals.capacity}? Carguemos tu primer objetivo.\n1) Cargar objetivo\n2) Más tarde`,
      ],
      [
        event('punto_de_partida_confirmado', {
          duration_seconds: Math.max(
            0,
            Math.floor((deps.now.getTime() - next.startedAt.getTime()) / 1000),
          ),
        }),
      ],
      { publish: 'baseline' },
    );
  }
}

async function handleAdjust(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    result,
    scratch,
    stagePrompt,
    offTopic,
    choice,
  } = ctx;
  if (next.step === 'adjust') {
    const selected = await choice(
      input,
      ['Ingresos', 'Categorías', 'Gastos', 'Tarjetas y préstamos'],
      deps.extractor,
    );
    if (selected === undefined) return result(session, [offTopic(session)]);
    scratch(next).returnToStage6 = true;
    [openIncomeEdit, openCategoryEdit, openExpenseEdit, openCardEdit][
      selected
    ]?.(ctx);
    return result(next, [stagePrompt(next)]);
  }
}
export function onCloseInput(ctx: StageContext) {
  if (ctx.next.stage !== 6) return undefined;
  if (ctx.next.step === 'missing_check') return handleMissingCheck(ctx);
  if (ctx.next.step === 'missing') return handleMissing(ctx);
  if (ctx.next.step === 'deficit') return handleDeficit(ctx);
  if (ctx.next.step === 'result' || ctx.next.step === 'confirm')
    return handleClose(ctx);
  if (ctx.next.step === 'adjust') return handleAdjust(ctx);
  return undefined;
}
