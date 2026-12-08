import 'dotenv/config';
import { describe, expect, it } from 'vitest';
import { resolveModel, roles } from '../config/llm.config';
import { createOnboardingExtractor } from './extractor';
import type { SessionState } from './onboarding.types';
import { newSession, step } from './onboarding.machine';

const enabled = Boolean(process.env.OPENAI_API_KEY);
const realExtractor = () =>
  createOnboardingExtractor(
    resolveModel(
      roles.extractor,
      { OPENAI_API_KEY: process.env.OPENAI_API_KEY },
      { cacheKey: 'onboarding-extractor-live-test' },
    ),
  );
function paymentPlanPdf() {
  const stream =
    'BT /F1 12 Tf 40 750 Td (Plan de pagos: cuota 120000 el 10 de enero de 2027) Tj ET';
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream\nendobj`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${object}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf);
}

describe.skipIf(!enabled)('live onboarding extractor (OpenAI)', () => {
  it('parses names and single or multiple incomes', async () => {
    const extractor = realExtractor();
    const name = await extractor.parseName('Soy Ana');
    expect(name.offTopic).toBe(false);
    expect(name.name).toBeTruthy();

    const income = await extractor.parseIncome('cobro 1.200.000 el 5, fijo');
    expect(income.offTopic).toBe(false);
    expect(income.amount).toBe('1200000.00');
    expect(income.payDay).toBe(5);

    const batch = await extractor.parseIncome(
      '1200000 el 5 fijo y un alquiler de 150 mil que varía',
    );
    expect(batch.offTopic).toBe(false);
    const batchIncomes = Array.isArray(batch.incomes) ? batch.incomes : [];
    expect(
      batchIncomes.length > 0 || typeof batch.amount === 'string',
      JSON.stringify(batch),
    ).toBe(true);
  }, 90_000);

  it('classifies choices and category selections', async () => {
    const extractor = realExtractor();
    expect(await extractor.classifyChoice('sí', ['Sí', 'Todavía no'])).toBe(0);
    expect(
      await extractor.classifyChoice('todavía no', ['Sí', 'Todavía no']),
    ).toBe(1);
    const categories =
      await extractor.parseCategorySelection('1, 3 y gimnasio');
    expect(categories.offTopic).toBe(false);
    expect(Array.isArray(categories.categories)).toBe(true);
  }, 90_000);

  it('parses category detail and unknown amounts', async () => {
    const extractor = realExtractor();
    const detail = await extractor.parseCategoryDetail(
      '85 mil por mes, débito automático de la Visa del Galicia',
    );
    expect(detail.offTopic).toBe(false);
    expect(detail.amount).toBe('85000.00');

    const unknown = await extractor.parseCategoryDetail('no sé');
    expect(unknown.offTopic).toBe(false);
    expect(unknown.unknown).toBe(true);
  }, 90_000);

  it('parses a maximum amount', async () => {
    const extractor = realExtractor();
    const max = await extractor.parseMaxChoice('bajalo a 50 mil');
    expect(max.offTopic).toBe(false);
    expect(max.amount).toBe('50000.00');
  }, 90_000);

  it('parses loan data', async () => {
    const extractor = realExtractor();
    const loan = await extractor.parseLoan(
      'pago 120 mil, voy por la 12 de 36, UVA',
    );
    expect(loan.offTopic).toBe(false);
    expect(loan.monthlyPayment).toBe('120000.00');
    expect(loan.adjusts).toBe('adjusts');
  }, 90_000);

  it('parses an attached loan payment plan', async () => {
    const extractor = realExtractor();
    const pdf = paymentPlanPdf();
    const plan = await extractor.parseLoanPlan([
      {
        kind: 'file',
        mimeType: 'application/pdf',
        fetchData: () => Promise.resolve(pdf),
      },
    ]);
    expect(plan.offTopic).toBe(false);
  }, 90_000);

  it('parses statements, post-close spending, missing items, and corrections', async () => {
    const extractor = realExtractor();
    const statement = await extractor.parseCardStatement(
      'Resumen Visa Galicia: saldo a pagar $85.000, vence el 10/01/2027.',
    );
    expect(statement.offTopic).toBe(false);
    expect(Array.isArray(statement.commitments)).toBe(true);

    const postClose = await extractor.parsePostClose(
      'Después del cierre gasté 12 mil en supermercado.',
    );
    expect(postClose.offTopic).toBe(false);

    const missing = await extractor.parseMissingItem(
      'la patente, unos 200 mil por año',
    );
    expect(missing.offTopic).toBe(false);
    expect(missing.name).toBeTruthy();

    const offTopic = await extractor.parseName('café 3500');
    expect(offTopic.offTopic).toBe(true);

    const correction = await extractor.applyCorrection(
      'El sueldo es 1.300.000',
      {
        stage: 2,
        draft: {
          incomes: [
            {
              key: 'income-live',
              label: 'Sueldo',
              amount: '1200000.00',
              currency: 'ARS',
              frequency: 'monthly',
            },
          ],
        },
      },
    );
    expect(correction.offTopic).toBe(false);
    expect(Array.isArray(correction.edits)).toBe(true);
  }, 180_000);

  it('completes a basic onboarding transcript through the real machine', async () => {
    const { session, trace } = await driveTranscript();
    expect(session.status, trace.join('\n')).toBe('completed');
    expect(session.draft.incomes[0]?.amount, trace.join('\n')).toBe(
      '1200000.00',
    );
  }, 180_000);
});

const transcriptReplies = new Map([
  ['1/name', 'Ana'],
  ['2/income', 'cobro 1.200.000 el 5, fijo'],
  ['2/income_received', 'todavía no'],
  ['2/income_more', 'no, es el único'],
  ['6/missing_check', 'está todo'],
]);

function transcriptReply({ stage, step }: SessionState): string {
  if (step !== 'confirm_stage') {
    if (stage === 3) return 'ninguna';
    if (stage === 4) return 'seguimos';
  }
  return transcriptReplies.get(`${stage}/${step}`) ?? '1';
}

async function driveTranscript() {
  const extractor = realExtractor();
  const deps = {
    extractor,
    fx: { usdArs: () => Promise.resolve('1000.00') },
    now: new Date(),
  };
  let session: SessionState = newSession('live-test', deps.now, {});
  const trace: string[] = [];
  for (let index = 0; index < 24 && session.status !== 'completed'; index++) {
    const text = transcriptReply(session);
    const result = await step(
      session,
      { id: `live-${index}`, text, attachments: [] },
      deps,
    );
    session = result.session;
    trace.push(`${text} => ${session.stage}/${session.step}`);
  }
  return { session, trace };
}
