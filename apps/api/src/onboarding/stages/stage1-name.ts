import type { SessionState } from '../onboarding.types';
import { askName, transparency } from './copy';

export function renderStage1(session: SessionState): string {
  return session.step === 'name' ? askName : transparency;
}

import type { StageContext } from './shared';
import { toText as text } from './shared';

export async function onNameInput(ctx: StageContext) {
  const { session, next, input, deps, result, offTopic, stagePrompt, event } =
    ctx;
  if (next.stage === 1) {
    if (next.step === 'name') {
      const x = await deps.extractor.parseName(input);
      if (x.offTopic) return result(session, offTopic(session));
      next.draft.name = text(x, 'name') ?? input;
      next.step = 'transparency';
      return result(next, [stagePrompt(next)]);
    }
    if (
      (await ctx.choice(input, ['Entendido, sigamos'], deps.extractor)) ===
      undefined
    )
      return result(session, offTopic(session));
    next.stage = 2;
    next.step = 'income';
    return result(
      next,
      [stagePrompt(next)],
      [event('etapa_iniciada', { stage: 2 })],
    );
  }
}
