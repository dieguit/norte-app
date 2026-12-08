import { intro } from './copy';

export function renderStage0(): string {
  return intro;
}

import type { StageContext } from './shared';

export async function onPathInput(ctx: StageContext) {
  const {
    session,
    next,
    input,
    deps,
    choice,
    result,
    offTopic,
    stagePrompt,
    event,
  } = ctx;
  if (next.stage === 0) {
    const selected = await choice(
      input,
      ['Lo básico ahora', 'Todo hoy'],
      deps.extractor,
    );
    if (selected === undefined) return result(session, [offTopic(session)]);
    next.path = selected === 0 ? 'basic' : 'full';
    next.stage = 1;
    next.step = next.draft.name ? 'transparency' : 'name';
    return result(
      next,
      [
        ...(deps.playlistUrl
          ? [
              `Si querés, ponete esto de fondo 🎧 ${deps.playlistUrl} Arrancamos 👇`,
            ]
          : []),
        stagePrompt(next),
      ],
      [
        event('camino_elegido', { path: next.path }),
        event('etapa_iniciada', { stage: 1 }),
      ],
    );
  }
}
