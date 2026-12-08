import type { SessionState } from '../onboarding.types';
import { renderStage0 } from './stage0-path';
import { renderStage1 } from './stage1-name';
import { renderStage2 } from './stage2-income';
import { renderStage3 } from './stage3-categories';
import { renderStage4 } from './stage4-details';
import { renderStage5 } from './stage5-cards-loans';
import { renderStage6 } from './stage6-close';
import { clarification, stageSummaries } from './copy';

export function renderStep(session: SessionState): string {
  if (session.step === 'confirm_stage')
    return stageSummaries[session.stage]?.(session) ?? '';
  if (session.step === 'correction') return clarification.correction;
  const renderers = [
    () => renderStage0(),
    renderStage1,
    renderStage2,
    renderStage3,
    renderStage4,
    renderStage5,
    renderStage6,
  ];
  return renderers[session.stage]?.(session) ?? '';
}
