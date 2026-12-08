import type {
  DraftCategory,
  DraftCategoryDetail,
  InboundMessage,
  MachineResult,
  SessionState,
} from '../onboarding.types';
import type { Extracted, OnboardingExtractor } from '../extractor';
import { matchOption, numberedOptions, normalizeOption } from '../options';
import { stageSummary } from './confirm-correct';

export type MachineDeps = {
  extractor: OnboardingExtractor;
  fx: { usdArs(): Promise<string | null> };
  now: Date;
  playlistUrl?: string;
};

export type StageContext = {
  session: SessionState;
  next: SessionState;
  input: string;
  msg: InboundMessage;
  deps: MachineDeps;
  result: (
    session: SessionState,
    replies?: string[],
    events?: MachineResult['events'],
    extra?: Partial<MachineResult>,
  ) => MachineResult;
  event: (
    name: MachineResult['events'][number]['name'],
    props?: Record<string, unknown>,
  ) => MachineResult['events'][number];
  opts: (labels: string[]) => string;
  scratch: (session: SessionState) => Record<string, unknown>;
  stagePrompt: (session: SessionState) => string;
  offTopic: (session: SessionState) => string;
  choice: (
    input: string,
    labels: string[],
    extractor: OnboardingExtractor,
  ) => Promise<number | undefined>;
  summaries: Record<number, (session: SessionState) => string>;
  advanceDetail: (session: SessionState) => MachineResult;
  saveDetail: (
    session: SessionState,
    category: DraftCategory,
    raw: Record<string, unknown>,
  ) => MachineResult;
  normalizeBrand: (value: string) => 'visa' | 'master' | 'amex' | 'other';
};

const draftScratch = (session: SessionState) => (session.draft.scratch ??= {});

export const toText = (x: Extracted, key: string) =>
  typeof x[key] === 'string' || typeof x[key] === 'number'
    ? String(x[key])
    : undefined;

const makeResult = (
  session: SessionState,
  replies: string[] = [],
  events: MachineResult['events'] = [],
  extra: Partial<MachineResult> = {},
): MachineResult => ({
  session,
  replies,
  events,
  outcome: 'handled',
  ...extra,
});

const makeEvent = (
  name: MachineResult['events'][number]['name'],
  props?: Record<string, unknown>,
) => ({ name, ...(props ? { props } : {}) });

const choice = async (
  input: string,
  labels: string[],
  extractor: OnboardingExtractor,
): Promise<number | undefined> => {
  const matched = matchOption(input, labels);
  if (matched !== undefined) return matched;
  const classified = await extractor.classifyChoice(input, labels);
  return typeof classified === 'number' &&
    classified >= 0 &&
    classified < labels.length
    ? classified
    : undefined;
};

const summaries: Record<number, (session: SessionState) => string> = {
  2: (session) => stageSummary(2, session),
  3: (session) => stageSummary(3, session),
  4: (session) => stageSummary(4, session),
  5: (session) => stageSummary(5, session),
};

function advanceDetail(
  session: SessionState,
  stagePrompt: (session: SessionState) => string,
): MachineResult {
  const current = Number(draftScratch(session).detailIndex ?? 0);
  const index = Number.isInteger(current) && current >= 0 ? current + 1 : 0;
  draftScratch(session).detailIndex = index;
  draftScratch(session).detail = undefined;
  draftScratch(session).missingDetail = undefined;
  draftScratch(session).unknownOnce = false;
  session.step =
    index >= session.draft.categories.length ? 'confirm_stage' : 'detail';
  return makeResult(session, [
    session.step === 'confirm_stage'
      ? summaries[4](session)
      : stagePrompt(session),
  ]);
}

function categoryDetail(
  category: DraftCategory,
  raw: Record<string, unknown>,
): DraftCategoryDetail {
  return {
    categoryKey: category.key,
    ...detailAmount(raw.occurrenceAmount ?? raw.amount),
    currency: raw.currency === 'USD' ? 'USD' : 'ARS',
    frequency:
      (raw.frequency as DraftCategoryDetail['frequency'] | undefined) ??
      'monthly',
    isFixed:
      typeof raw.isFixed === 'boolean'
        ? raw.isFixed
        : category.level === 'essential',
    ...(raw.paymentMethod
      ? {
          paymentMethod:
            raw.paymentMethod as DraftCategoryDetail['paymentMethod'],
        }
      : {}),
    ...(typeof raw.cardKey === 'string' ? { cardKey: raw.cardKey } : {}),
    ...(raw.dueDay ? { dueDay: Number(raw.dueDay) } : {}),
  };
}

function detailAmount(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? { occurrenceAmount: String(value) }
    : {};
}

function saveDetail(
  session: SessionState,
  category: DraftCategory,
  raw: Record<string, unknown>,
  stagePrompt: (session: SessionState) => string,
): MachineResult {
  session.draft.details = session.draft.details.filter(
    (item) => item.categoryKey !== category.key,
  );
  session.draft.details.push(categoryDetail(category, raw));
  if (category.level !== 'essential') {
    session.step = 'max';
    draftScratch(session).maxCategory = category.key;
    draftScratch(session).missingDetail = ['max'];
    return makeResult(session, [stagePrompt(session)]);
  }
  return advanceDetail(session, stagePrompt);
}

const normalizeBrand = (
  value: string,
): 'visa' | 'master' | 'amex' | 'other' => {
  const normalized = normalizeOption(value);
  return normalized.includes('visa')
    ? 'visa'
    : normalized.includes('master')
      ? 'master'
      : normalized.includes('amex')
        ? 'amex'
        : 'other';
};

export function createStageRuntime(
  stagePrompt: (session: SessionState) => string,
) {
  return {
    result: makeResult,
    event: makeEvent,
    opts: (labels: string[]) => numberedOptions(labels),
    scratch: draftScratch,
    summaries,
    choice,
    offTopic: (session: SessionState) =>
      `Primero terminemos tu punto de partida 🧭\n${stagePrompt(session)}`,
    advanceDetail: (session: SessionState) =>
      advanceDetail(session, stagePrompt),
    saveDetail: (
      session: SessionState,
      category: DraftCategory,
      raw: Record<string, unknown>,
    ) => saveDetail(session, category, raw, stagePrompt),
    normalizeBrand,
  };
}
