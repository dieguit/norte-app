import type { SessionState } from '../onboarding.types';

export function renderStage1(session: SessionState): string {
  return session.step === 'name'
    ? '¿Cómo te llamo?'
    : 'Antes de arrancar, algo importante: hoy Norte no se conecta a tu banco ni a tus tarjetas. Trabaja con lo que vos le contás, y nadie puede mover tu plata desde acá. Cuanto más real sea lo que cargues, más útil va a ser lo que te devolvemos. No hay números buenos ni malos y nadie te juzga.\n1) Entendido, sigamos';
}

import type { StageContext } from './shared';
import { toText as text } from './shared';

export async function onNameInput(ctx: StageContext) {
  const { session, next, input, deps, result, offTopic, stagePrompt, event } =
    ctx;
  if (next.stage === 1) {
    if (next.step === 'name') {
      const x = await deps.extractor.parseName(input);
      if (x.offTopic) return result(session, [offTopic(session)]);
      next.draft.name = text(x, 'name') ?? input;
      next.step = 'transparency';
      return result(next, [stagePrompt(next)]);
    }
    next.stage = 2;
    next.step = 'income';
    return result(
      next,
      [
        'Empecemos por lo que entra 💰 Contame tu ingreso principal: cuánto cobrás en mano por mes, qué día y si es fijo o cambia.',
      ],
      [event('etapa_iniciada', { stage: 2 })],
    );
  }
}
