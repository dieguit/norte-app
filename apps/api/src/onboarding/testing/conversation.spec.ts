import { describe, expect, it } from 'vitest';
import { newSession, resumePrompt, start, step } from '../onboarding.machine';
import { FakeExtractor } from './fake-extractor';
import { calculateCapacity } from '../capacity';
import type { MachineDeps } from '../onboarding.machine';
import type { SessionState } from '../onboarding.types';
import { renderStage4 } from '../stages/stage4-details';

const now = new Date('2026-12-04T12:00:00Z');
const deps = (
  extractor: FakeExtractor,
  fx: string | null = '1000.00',
): MachineDeps => ({
  extractor,
  fx: { usdArs: () => Promise.resolve(fx) },
  now,
});
async function say(
  session: SessionState,
  text: string,
  engine: MachineDeps,
  attachments: SessionState extends never
    ? never
    : { kind: 'image' | 'file'; fetchData: () => Promise<Buffer> }[] = [],
) {
  const output = await step(
    session,
    { id: crypto.randomUUID(), text, attachments },
    engine,
  );
  return output;
}
function transcript(
  engine: MachineDeps,
  initial = newSession('u', now, { name: 'Ana' }),
) {
  let s = initial;
  const history: string[] = [];
  const turn = async (text: string) => {
    const r = await say(s, text, engine);
    s = r.session;
    history.push(`${text} => ${s.stage}/${s.step} ${r.replies[0] ?? ''}`);
    return r;
  };
  return { turn, session: () => s, history };
}

describe('onboarding conversation transcript', () => {
  it.each([
    ['todas', 'ninguna'],
    ['todos', 'ninguno'],
    ['¡Todas las anteriores!', 'No'],
  ])(
    'selects the entire round for %s and skips a round for %s',
    async (all, none) => {
      const fake = new FakeExtractor();
      fake.enqueue('parseCategorySelection', {
        offTopic: false,
        categories: [3, 'Familia'],
      });
      const initial = newSession('u', now, { name: 'Ana' });
      const chat = transcript(deps(fake), {
        ...initial,
        stage: 3,
        step: 'round1',
      });

      await chat.turn(all);
      await chat.turn(none);
      await chat.turn('3 y Familia');

      const categories = chat.session().draft.categories;
      expect(categories.map((category) => category.standardKey)).toEqual([
        'housing',
        'building_fees',
        'school',
        'health',
        'insurance',
        'loans',
        'taxes',
        'caregiving',
        'subscriptions',
        undefined,
      ]);
      expect(categories.filter((category) => category.custom)).toEqual([
        expect.objectContaining({ name: 'Familia' }),
      ]);
      expect(chat.session().step).toBe('confirm_stage');
    },
  );

  it('completes the basic path and emits baseline publish', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', {
      offTopic: false,
      amount: '100000.00',
      label: 'Sueldo',
      currency: 'ARS',
    });
    fake.enqueue(
      'parseCategorySelection',
      { offTopic: false, categories: ['Alquiler o hipoteca'] },
      { offTopic: false, categories: [] },
      { offTopic: false, categories: [] },
    );
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '30000.00',
      paymentMethod: 'transfer',
    });
    const chat = transcript(deps(fake));
    await chat.turn('1');
    await chat.turn('1');
    await chat.turn('1.000.000, día 5, fijo');
    await chat.turn('1');
    await chat.turn('1');
    await chat.turn('1');
    await chat.turn('Alquiler');
    await chat.turn('ninguna');
    await chat.turn('ninguna');
    await chat.turn('1');
    await chat.turn('30000 por transferencia');
    await chat.turn('1');
    await chat.turn('1');
    const closed = await chat.turn('1');
    expect(closed.publish, chat.history.join('\n')).toBe('baseline');
    expect(closed.session.status).toBe('completed');
  });

  it('runs the full path with card statement and a loan', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', { offTopic: false, amount: '100000.00' });
    fake.enqueue(
      'parseCategorySelection',
      { offTopic: false, categories: [] },
      { offTopic: false, categories: [] },
      { offTopic: false, categories: [] },
    );
    fake.enqueue('parseCardStatement', {
      offTopic: false,
      card: { key: 'v', brand: 'visa', bank: 'Galicia' },
      commitments: [
        {
          cardKey: 'v',
          kind: 'installment',
          description: 'Compra',
          amount: '1000.00',
          currency: 'ARS',
          dueMonth: '2026-12-01',
          paid: false,
        },
      ],
    });
    fake.enqueue('parsePostClose', { offTopic: false });
    fake.enqueue('parseLoan', {
      offTopic: false,
      monthlyPayment: '5000.00',
      remainingInstallments: 12,
      adjusts: 'fixed',
    });
    const chat = transcript(deps(fake));
    await chat.turn('2');
    await chat.turn('1');
    await chat.turn('ingreso');
    await chat.turn('1');
    await chat.turn('1');
    await chat.turn('1');
    await chat.turn('ninguna');
    await chat.turn('ninguna');
    await chat.turn('ninguna');
    await chat.turn('1');
    await chat.turn('1');
    await chat.turn('resumen');
    await chat.turn('Ya lo pagué');
    await chat.turn('No');
    await chat.turn('Sí');
    await chat.turn('detalle préstamo');
    await chat.turn('Sí');
    await chat.turn('Seguir');
    await chat.turn('No');
    await chat.turn('1');
    await chat.turn('1');
    const closed = await chat.turn('1');
    expect(closed.publish, chat.history.join('\n')).toBe('baseline');
    expect(closed.session.draft.cards).toHaveLength(1);
    expect(closed.session.draft.loans).toHaveLength(1);
    expect(closed.session.draft.preview?.totals.essential).toBe('5000.00');
  });

  it('repeats off-topic, leaves a twice-unknown category pending, resumes after a nudge, and blocks USD without FX', async () => {
    const fake = new FakeExtractor();
    const initial = newSession('u', now, { name: 'Ana' });
    const r = await say(initial, '/help', deps(fake));
    expect(r.replies).toEqual((await start(initial, deps(fake))).replies);
    const pending = await say(
      {
        ...initial,
        stage: 4,
        step: 'detail',
        draft: {
          ...initial.draft,
          categories: [
            { key: 'k', name: 'Gasto', level: 'essential', custom: false },
          ],
          scratch: { detailIndex: 0 },
        },
      },
      'no sé',
      deps(fake),
    );
    const pendingAgain = await say(pending.session, 'no sé', deps(fake));
    expect(pendingAgain.session.draft.details).toHaveLength(0);
    const nudged = { ...pending.session, nudgeCount: 1 };
    expect((await say(nudged, 'Seguimos', deps(fake))).replies).toEqual(
      pending.replies,
    );
    const usd = {
      ...newSession('usd', now, {}),
      stage: 6,
      step: 'missing_check',
      path: 'basic' as const,
      draft: {
        ...newSession('usd', now, {}).draft,
        incomes: [
          {
            key: 'usd',
            label: 'USD',
            amount: '1.00',
            currency: 'USD' as const,
            isFixed: true,
            frequency: 'monthly' as const,
          },
        ],
      },
    };
    expect((await say(usd, '1', deps(fake, null))).publish).toBeUndefined();
  });

  it('applies a correction and re-shows the stage summary', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('applyCorrection', {
      offTopic: false,
      edits: [
        {
          target: 'income',
          key: 'i',
          changes: { label: 'Sueldo corregido' },
        },
      ],
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 2,
      step: 'correction',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'i',
            label: 'Sueldo',
            amount: '10.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
        ],
      },
    };
    const summary = await say(session, 'El nombre del ingreso', deps(fake));
    expect(summary.session.draft.incomes[0].label).toBe('Sueldo corregido');
    expect(summary.replies[0]).toContain('Sueldo corregido');
  });

  it('keeps an older category confirmation on its summary when a reply does not match', async () => {
    const session = {
      ...newSession('u', now, {}),
      stage: 3,
      step: 'confirm_stage',
    };
    const engine = deps(new FakeExtractor());
    const ignored = await say(session, 'café 3500', engine);
    expect(ignored.session).toBe(session);
    expect(ignored.replies).toEqual(resumePrompt(session));
    expect(ignored.replies[0]).toBe(
      'Tus categorías: ninguna. ¿Así?\n1) Sí\n2) Corregir',
    );
    const confirmed = await say(ignored.session, 'Sí', engine);
    expect(confirmed.session).toMatchObject({
      stage: 4,
      step: 'confirm_stage',
    });
  });

  it('confirms unusual amounts and asks for card identity only once', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '85000.00',
      currency: 'ARS',
      confirmAmount: {
        field: 'amount',
        value: '85000.00',
        question: '¿Confirmás $85.000?',
      },
    });
    const base = newSession('u', now, {});
    const session = {
      ...base,
      stage: 4,
      step: 'detail',
      path: 'basic' as const,
      draft: {
        ...base.draft,
        categories: [
          {
            key: 'prepaga',
            name: 'Prepaga',
            level: 'essential' as const,
            custom: false,
          },
        ],
        scratch: { detailIndex: 0 },
      },
    };
    const confirm = await say(session, '85000', deps(fake));
    expect(confirm.session.step).toBe('confirm_amount');
    const method = await say(confirm.session, '1', deps(fake));
    expect(method.session.step).toBe('payment_method');
    const card = await say(method.session, 'Tarjeta', deps(fake));
    expect(card.session.step).toBe('card_identity');
    const saved = await say(card.session, 'Visa del Galicia', deps(fake));
    expect(saved.session.draft.cards).toHaveLength(1);
    expect(saved.session.draft.details[0]).toMatchObject({
      paymentMethod: 'card',
      cardKey: saved.session.draft.cards[0].key,
    });
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '85000.00',
      paymentMethod: 'card',
      cardBrand: 'visa',
      cardBank: 'Galicia',
    });
    const inline = await say(
      session,
      '85 mil con la Visa del Galicia',
      deps(fake),
    );
    expect(inline.session.step).toBe('confirm_stage');
    expect(inline.session.draft.details[0].cardKey).toBe(
      inline.session.draft.cards[0].key,
    );
  });

  it('accepts a deficit when the user says “Es así”', async () => {
    const fake = new FakeExtractor();
    const base = newSession('u', now, {});
    const session = {
      ...base,
      stage: 6,
      step: 'missing_check',
      path: 'basic' as const,
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'i',
            label: 'Ingreso',
            amount: '10.00',
            currency: 'ARS' as const,
            isFixed: true,
            frequency: 'monthly' as const,
          },
        ],
        categories: [
          {
            key: 'c',
            name: 'Alquiler',
            level: 'essential' as const,
            custom: false,
          },
        ],
        details: [
          {
            categoryKey: 'c',
            occurrenceAmount: '20.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: true,
          },
        ],
      },
    };
    const deficit = await say(session, '1', deps(fake));
    expect(deficit.session.step).toBe('deficit');
    expect(deficit.replies).toEqual([
      'Ojo: con lo que cargaste, sale más de lo que entra (−$10 por mes). ¿Falta algún ingreso o algún gasto quedó alto?\n1) Revisar ingresos\n2) Revisar gastos\n3) Es así',
    ]);
    const accepted = await say(deficit.session, 'Es así', deps(fake));
    expect(accepted.session.step).toBe('result');
    expect(accepted.session.draft.preview?.totals.capacity).toBe('-10.00');
  });

  it('accepts, declines, or passes a cards follow-up offer', async () => {
    const fake = new FakeExtractor();
    const engine = deps(fake);
    const base = {
      ...newSession('u', now, {}),
      path: 'basic' as const,
      status: 'completed' as const,
      cardsOffer: 'sent' as const,
    };
    const accepted = await say(base, '1', engine);
    expect(accepted.session.mode).toBe('cards_followup');
    expect(accepted.session.status).toBe('active');
    expect((await say(base, 'Más tarde', engine)).session.cardsOffer).toBe(
      'declined',
    );
    expect((await say(base, 'hola', engine)).outcome).toBe('pass');
  });

  it('tracks receipt for each parsed income and asks for missing amounts', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', {
      offTopic: false,
      incomes: [
        { label: 'Sueldo', amount: '1000.00', currency: 'ARS' },
        { label: 'Alquiler', amount: '500.00', currency: 'ARS' },
      ],
    });
    const base = newSession('u', now, {});
    const initial = { ...base, stage: 2, step: 'income' };
    const parsed = await say(initial, 'cobro sueldo y alquiler', deps(fake));
    const first = await say(parsed.session, 'Sí', deps(fake));
    const second = await say(first.session, 'No', deps(fake));
    expect(second.session.draft.incomes).toHaveLength(2);
    expect(second.session.draft.incomes[0].receivedMonth).toBe('2026-12-01');
    expect(second.session.draft.incomes[1].receivedMonth).toBeUndefined();

    fake.enqueue('parseIncome', {
      offTopic: false,
      label: 'Ingreso principal',
    });
    const missing = await say(initial, 'cobro', deps(fake));
    expect(missing.session.draft.incomes).toHaveLength(0);
    expect(missing.replies[0]).toContain('¿Cuánto cobrás');
  });

  it('reasks invalid max values and accepts an explicit zero', async () => {
    const base = newSession('u', now, {});
    const session = {
      ...base,
      stage: 4,
      step: 'max',
      draft: {
        ...base.draft,
        categories: [
          { key: 'c', name: 'Salidas', level: 'treat' as const, custom: false },
        ],
        details: [
          {
            categoryKey: 'c',
            occurrenceAmount: '100.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: false,
          },
        ],
        scratch: { detailIndex: 0, maxCategory: 'c', missingDetail: ['max'] },
      },
    };
    const fake = new FakeExtractor();
    const other = await say(session, '3', deps(fake));
    const invalid = await say(other.session, 'muchísimo', deps(fake));
    expect(invalid.session.step).toBe('max_other');
    expect(invalid.session.draft.details[0].maxAmount).toBeUndefined();
    const zero = await say(invalid.session, '0', deps(fake));
    expect(zero.session.draft.details[0].maxAmount).toBe('0.00');
  });

  it('processes the first close confirmation and scopes correction to its stage', async () => {
    const fake = new FakeExtractor();
    const base = newSession('u', now, {});
    const close = {
      ...base,
      stage: 6,
      step: 'confirm',
      path: 'basic' as const,
      draft: {
        ...base.draft,
        preview: {
          revision: 0,
          totals: {
            income: '100.00',
            essential: '0.00',
            reducibleMax: '0.00',
            treatMax: '0.00',
            capacity: '100.00',
            pendingCategoryKeys: [],
          },
        },
      },
    };
    const confirmed = await say(close, '1', deps(fake));
    expect(confirmed.publish).toBe('baseline');

    fake.enqueue('applyCorrection', {
      offTopic: false,
      incomes: [{ amount: '200.00', label: 'Corregido' }],
      categories: [{ key: 'foreign', name: 'Injected', level: 'essential' }],
    });
    const correction = {
      ...base,
      stage: 2,
      step: 'correction',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'income',
            label: 'Sueldo',
            amount: '100.00',
            currency: 'ARS' as const,
            isFixed: true,
            frequency: 'monthly' as const,
          },
        ],
      },
    };
    const corrected = await say(correction, 'cambiá el monto', deps(fake));
    expect(corrected.session.draft.incomes[0].key).toBe('income');
    expect(corrected.session.draft.categories).toHaveLength(0);
  });

  it('resumes the exact max prompt and publishes accepted cards follow-up', async () => {
    const fake = new FakeExtractor();
    const base = newSession('u', now, {});
    const max = {
      ...base,
      stage: 4,
      step: 'max',
      draft: {
        ...base.draft,
        categories: [
          { key: 'c', name: 'Salidas', level: 'treat' as const, custom: false },
        ],
        scratch: { detailIndex: 0, missingDetail: ['max'] },
      },
    };
    expect(
      (await say({ ...max, nudgeCount: 1 }, 'Seguimos', deps(fake))).replies[0],
    ).toContain('Otro número');
    const followup = await step(
      { ...base, stage: 5, step: 'confirm_stage', mode: 'cards_followup' },
      { id: 'done', text: '1', attachments: [] },
      deps(fake),
    );
    expect(followup.publish).toBe('cards');
  });

  it('links a loan to an already declared installment without adding capacity twice', async () => {
    const base = newSession('u', now, {});
    const existing = {
      ...base,
      stage: 5,
      step: 'loan_plan',
      path: 'full' as const,
      draft: {
        ...base.draft,
        categories: [
          {
            key: 'loan-category',
            name: 'Cuota de un préstamo',
            level: 'essential' as const,
            custom: false,
          },
        ],
        details: [
          {
            categoryKey: 'loan-category',
            occurrenceAmount: '5000.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: true,
          },
        ],
        scratch: {
          loan: {
            monthlyPayment: '5000.00',
            currency: 'ARS',
            remainingInstallments: 12,
            adjusts: 'fixed',
          },
        },
      },
    };
    const saved = await say(existing, 'Seguir', deps(new FakeExtractor()));
    expect(saved.session.draft.details).toHaveLength(1);
    expect(saved.session.draft.loans[0].categoryKey).toBe('loan-category');
    expect(calculateCapacity(saved.session.draft).essential).toBe('5000.00');
  });

  it('skips card statements when the user has no cards', async () => {
    const session = {
      ...newSession('u', now, {}),
      stage: 5,
      step: 'card',
      path: 'full' as const,
    };
    const result = await say(
      session,
      'No tengo tarjetas',
      deps(new FakeExtractor()),
    );
    expect(result.session.step).toBe('loan');
    expect(result.session.draft.cards).toHaveLength(0);
  });

  it('auto-matches one statement line and asks the user to resolve ambiguous lines', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseCardStatement', {
      offTopic: false,
      brand: 'visa',
      bank: 'Galicia',
      commitments: [
        {
          cardKey: 'untrusted',
          kind: 'installment',
          description: 'Compra A',
          amount: '2000.00',
          currency: 'ARS',
          dueMonth: '2026-12-01',
          paid: false,
        },
        {
          cardKey: 'untrusted',
          kind: 'installment',
          description: 'Compra B',
          amount: '1025.00',
          currency: 'ARS',
          dueMonth: '2026-12-01',
          paid: false,
        },
      ],
    });
    const base = newSession('u', now, {});
    const session = {
      ...base,
      stage: 5,
      step: 'card',
      path: 'full' as const,
      draft: {
        ...base.draft,
        cards: [{ key: 'owned-card', brand: 'visa' as const, bank: 'Galicia' }],
        categories: [
          {
            key: 'super',
            name: 'Súper y almacén',
            level: 'reducible' as const,
            custom: false,
          },
          {
            key: 'farmacia',
            name: 'Farmacia',
            level: 'reducible' as const,
            custom: false,
          },
          { key: 'ropa', name: 'Ropa', level: 'treat' as const, custom: false },
        ],
        details: [
          {
            categoryKey: 'super',
            occurrenceAmount: '1000.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: false,
            paymentMethod: 'card' as const,
            cardKey: 'owned-card',
          },
          {
            categoryKey: 'farmacia',
            occurrenceAmount: '1050.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: false,
            paymentMethod: 'card' as const,
            cardKey: 'owned-card',
          },
          {
            categoryKey: 'ropa',
            occurrenceAmount: '2000.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: false,
            paymentMethod: 'card' as const,
            cardKey: 'owned-card',
          },
        ],
      },
    };
    const asked = await say(session, 'Resumen', deps(fake), [
      {
        kind: 'file',
        fetchData: () => Promise.resolve(Buffer.from('statement')),
      },
    ]);
    expect(asked.session.step).toBe('match');
    expect(asked.session.draft.matches).toEqual([
      { commitmentIndex: 0, categoryKey: 'ropa', status: 'matched' },
    ]);
    const resolved = await say(asked.session, '1', deps(fake));
    expect(resolved.session.draft.matches[1]).toEqual({
      commitmentIndex: 1,
      categoryKey: 'super',
      status: 'user_confirmed',
    });
    expect(resolved.session.step).toBe('statement_status');
  });

  it('records “ninguno” as a rejected ambiguous statement match', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseCardStatement', {
      offTopic: false,
      brand: 'visa',
      bank: 'Galicia',
      commitments: [
        {
          kind: 'installment',
          description: 'Compra',
          amount: '1025.00',
          currency: 'ARS',
          dueMonth: '2026-12-01',
          paid: false,
        },
      ],
    });
    const base = newSession('u', now, {});
    const session = {
      ...base,
      stage: 5,
      step: 'card',
      path: 'full' as const,
      draft: {
        ...base.draft,
        cards: [{ key: 'owned-card', brand: 'visa' as const, bank: 'Galicia' }],
        categories: [
          {
            key: 'super',
            name: 'Súper y almacén',
            level: 'reducible' as const,
            custom: false,
          },
          {
            key: 'farmacia',
            name: 'Farmacia',
            level: 'reducible' as const,
            custom: false,
          },
        ],
        details: [
          {
            categoryKey: 'super',
            occurrenceAmount: '1000.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: false,
            paymentMethod: 'card' as const,
            cardKey: 'owned-card',
          },
          {
            categoryKey: 'farmacia',
            occurrenceAmount: '1050.00',
            currency: 'ARS' as const,
            frequency: 'monthly' as const,
            isFixed: false,
            paymentMethod: 'card' as const,
            cardKey: 'owned-card',
          },
        ],
      },
    };
    const asked = await say(session, 'Resumen', deps(fake), [
      {
        kind: 'file',
        fetchData: () => Promise.resolve(Buffer.from('statement')),
      },
    ]);
    const rejected = await say(asked.session, 'Ninguno', deps(fake));
    expect(rejected.session.draft.matches[0]).toMatchObject({
      commitmentIndex: 0,
      status: 'rejected',
    });
    expect(rejected.session.step).toBe('statement_status');
  });

  it('merges an income amount clarification into its pending entry', async () => {
    const fake = new FakeExtractor();
    fake.enqueue(
      'parseIncome',
      { offTopic: false, label: 'Sueldo', frequency: 'monthly' },
      { offTopic: false, amount: '85000.00', currency: 'ARS' },
    );
    const initial = {
      ...newSession('u', now, {}),
      stage: 2,
      step: 'income',
    };
    const asked = await say(initial, 'cobro un sueldo', deps(fake));
    expect(asked.session.step).toBe('income');
    const saved = await say(asked.session, '85000 por mes', deps(fake));
    expect(saved.session.draft.incomes).toHaveLength(1);
    expect(saved.session.draft.incomes[0]).toMatchObject({
      label: 'Sueldo',
      amount: '85000.00',
      currency: 'ARS',
    });
  });

  it('falls back to top-level income fields when the model returns an empty incomes array', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', {
      offTopic: false,
      incomes: [],
      amount: '5000000.00',
      label: 'Sueldo',
      frequency: 'monthly',
    });
    const session = {
      ...newSession('u', now, {}),
      stage: 2,
      step: 'income',
    };
    const queued = await say(session, 'cinco millones', deps(fake));
    expect(queued.session.draft.incomes).toHaveLength(1);
    expect(queued.session.draft.incomes[0].amount).toBe('5000000.00');
    fake.choice = 0;
    const received = await say(queued.session, 'Sí', deps(fake));
    expect(received.session.draft.incomes[0].receivedMonth).toBe('2026-12-01');
  });

  it('reasks instead of indexing outside the income list from stale scratch', async () => {
    const fake = new FakeExtractor();
    fake.choice = 0;
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 2,
      step: 'income_received',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'salary',
            label: 'Sueldo',
            amount: '50000.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
        ],
        scratch: { incomeReceivedIndex: 9 },
      },
    };
    const result = await say(session, 'sí', deps(fake));
    expect(result.session.step).toBe('income');
    expect(result.session.draft.incomes[0].receivedMonth).toBeUndefined();
  });

  it('requires expected months for one-off income before saving', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', {
      offTopic: false,
      label: 'Aguinaldo',
      amount: '40000.00',
      frequency: 'semiannual',
    });
    const session = {
      ...newSession('u', now, {}),
      stage: 2,
      step: 'income',
    };
    const asked = await say(session, 'aguinaldo', deps(fake));
    expect(asked.session.step).toBe('income_months');
    expect(asked.session.draft.incomes).toHaveLength(0);
    const saved = await say(asked.session, 'junio y diciembre', deps(fake));
    expect(saved.session.draft.incomes[0].expectedMonths).toEqual([
      '2027-06-01',
      '2027-12-01',
    ]);
  });

  it('asks for months before confirming a correction to non-monthly income', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('applyCorrection', {
      offTopic: false,
      edits: [
        {
          target: 'income',
          key: 'bonus',
          changes: { frequency: 'semiannual' },
        },
      ],
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 2,
      step: 'correction',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'bonus',
            label: 'Bono',
            amount: '50000.00',
            currency: 'ARS',
            isFixed: false,
            frequency: 'monthly',
          },
        ],
      },
    };
    const clarification = await say(
      session,
      'lo cobro cada seis meses',
      deps(fake),
    );
    expect(clarification.session.step).toBe('income_months');
    expect(clarification.replies[0]).toContain('¿en qué meses');
    expect(clarification.session.draft.incomes[0].frequency).toBe('semiannual');
    const confirmed = await say(
      clarification.session,
      'enero de 2027',
      deps(fake),
    );
    expect(confirmed.session.step).toBe('confirm_stage');
    expect(confirmed.session.draft.incomes[0].expectedMonths).toEqual([
      '2027-01-01',
    ]);
    expect(confirmed.replies[0]).toContain('¿Está bien?');
  });

  it('assigns each month answer only to the pending income being clarified', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', {
      offTopic: false,
      incomes: [
        { label: 'Bono A', amount: '100.00', frequency: 'semiannual' },
        { label: 'Bono B', amount: '200.00', frequency: 'semiannual' },
      ],
    });
    const session = {
      ...newSession('u', now, {}),
      stage: 2,
      step: 'income',
    };
    const first = await say(session, 'dos bonos', deps(fake));
    expect(first.session.step).toBe('income_months');
    const second = await say(first.session, 'enero de 2027', deps(fake));
    expect(second.session.step).toBe('income_months');
    const pending = second.session.draft.scratch?.pendingIncome as
      { expectedMonths?: string[] }[] | undefined;
    expect(pending?.[0].expectedMonths).toEqual(['2027-01-01']);
    expect(pending?.[1]).not.toHaveProperty('expectedMonths');
    const saved = await say(second.session, 'marzo de 2027', deps(fake));
    expect(
      saved.session.draft.incomes.map((income) => income.expectedMonths),
    ).toEqual([['2027-01-01'], ['2027-03-01']]);
  });

  it('applies corrections by server key and preserves untouched entries', async () => {
    const fake = new FakeExtractor();
    const base = newSession('u', now, {});
    const incomeSession: SessionState = {
      ...base,
      stage: 2,
      step: 'correction',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'income-a',
            label: 'Sueldo',
            amount: '100.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
          {
            key: 'income-b',
            label: 'Alquiler',
            amount: '50.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
        ],
      },
    };
    fake.enqueue('applyCorrection', {
      offTopic: false,
      edits: [
        {
          target: 'income',
          key: 'income-a',
          changes: { amount: '125.00' },
        },
      ],
    });
    const incomeResult = await say(
      incomeSession,
      'el sueldo es 125',
      deps(fake),
    );
    expect(
      incomeResult.session.draft.incomes.map((item) => item.amount),
    ).toEqual(['125.00', '50.00']);
    expect(incomeResult.replies[0]).toContain('Sueldo: $125');

    const detailSession: SessionState = {
      ...base,
      stage: 4,
      step: 'correction',
      draft: {
        ...base.draft,
        categories: [
          { key: 'rent', name: 'Alquiler', level: 'essential', custom: false },
          { key: 'food', name: 'Comida', level: 'essential', custom: false },
        ],
        details: [
          {
            categoryKey: 'rent',
            occurrenceAmount: '200.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
          {
            categoryKey: 'food',
            occurrenceAmount: '80.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
        ],
      },
    };
    fake.enqueue('applyCorrection', {
      offTopic: false,
      edits: [{ target: 'detail', key: 'rent', changes: { amount: '225.00' } }],
    });
    const detailResult = await say(detailSession, 'alquiler 225', deps(fake));
    expect(
      detailResult.session.draft.details.map((item) => item.occurrenceAmount),
    ).toEqual(['225.00', '80.00']);
    expect(detailResult.replies[0]).toContain('🔒 $305');

    const cardSession: SessionState = {
      ...base,
      stage: 5,
      step: 'correction',
      path: 'full',
      draft: {
        ...base.draft,
        cards: [
          { key: 'card-a', brand: 'visa', bank: 'Galicia' },
          { key: 'card-b', brand: 'amex', bank: 'Santander' },
        ],
        commitments: [
          {
            key: 'commitment-a',
            cardKey: 'card-a',
            kind: 'installment',
            description: 'Heladera',
            amount: '20.00',
            currency: 'ARS',
            dueMonth: '2026-12-01',
            paid: false,
          },
        ],
        loans: [
          {
            key: 'loan-a',
            monthlyPayment: '30.00',
            currency: 'ARS',
            remainingInstallments: 4,
            asOfMonth: '2026-12-01',
            adjusts: 'fixed',
            paymentPlanAttached: false,
            categoryKey: 'loan-category',
          },
        ],
        categories: [
          {
            key: 'loan-category',
            name: 'Cuota de un préstamo',
            level: 'essential',
            custom: false,
          },
        ],
        details: [
          {
            categoryKey: 'loan-category',
            occurrenceAmount: '30.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
        ],
      },
    };
    fake.enqueue('applyCorrection', {
      offTopic: false,
      edits: [
        { target: 'card', key: 'card-a', changes: { bank: 'BBVA' } },
        {
          target: 'commitment',
          key: 'commitment-a',
          changes: { amount: '25.00' },
        },
        {
          target: 'loan',
          key: 'loan-a',
          changes: { monthlyPayment: '35.00' },
        },
      ],
    });
    const cardResult = await say(cardSession, 'corrijo esos datos', deps(fake));
    expect(cardResult.session.draft.cards.map((item) => item.bank)).toEqual([
      'BBVA',
      'Santander',
    ]);
    expect(cardResult.session.draft.commitments[0].amount).toBe('25.00');
    expect(cardResult.session.draft.loans[0].monthlyPayment).toBe('35.00');
    expect(cardResult.session.draft.details[0].occurrenceAmount).toBe('35.00');
    expect(cardResult.replies[0]).toContain(
      'Tus tarjetas te comprometen $25 este mes',
    );
    expect(cardResult.replies[0]).toContain(
      'Tu préstamo termina en marzo de 2027',
    );
  });

  it('uses the keyed edit path for deficit review and replaces income', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseIncome', {
      offTopic: false,
      label: 'Sueldo',
      amount: '120.00',
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 6,
      step: 'deficit',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'income-a',
            label: 'Sueldo',
            amount: '100.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
        ],
      },
    };
    const editing = await say(session, 'Revisar ingresos', deps(fake));
    expect(editing.session.draft.scratch?.editingIncomeKey).toBe('income-a');
    const saved = await say(editing.session, '120', deps(fake));
    expect(saved.session.draft.incomes).toHaveLength(1);
    expect(saved.session.draft.incomes[0]).toMatchObject({
      key: 'income-a',
      amount: '120.00',
    });
  });

  it('seeds the selected expense for deficit review and preserves its other fields', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '125.00',
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 6,
      step: 'deficit',
      draft: {
        ...base.draft,
        categories: [
          { key: 'rent', name: 'Alquiler', level: 'essential', custom: false },
        ],
        details: [
          {
            categoryKey: 'rent',
            occurrenceAmount: '100.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
            paymentMethod: 'transfer',
          },
        ],
      },
    };
    const editing = await say(session, 'Revisar gastos', deps(fake));
    expect(editing.session.draft.scratch?.editingDetailKey).toBe('rent');
    expect(editing.session.draft.scratch?.detailIndex).toBe(0);
    const saved = await say(editing.session, 'eran 125', deps(fake));
    expect(saved.session.draft.details).toHaveLength(1);
    expect(saved.session.draft.details[0]).toMatchObject({
      categoryKey: 'rent',
      occurrenceAmount: '125.00',
      paymentMethod: 'transfer',
    });
  });

  it('uses the active card prompt instead of asking for amount again', () => {
    const session = {
      ...newSession('u', now, {}),
      step: 'card_identity',
      draft: {
        ...newSession('u', now, {}).draft,
        scratch: { missingDetail: ['amount'] },
      },
    };
    expect(renderStage4(session)).toContain('marca y banco');
  });

  it('uses typed card identity even when extraction marks the text off-topic', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseCardStatement', { offTopic: true });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 5,
      step: 'card',
      path: 'full',
    };
    const result = await say(session, 'Visa del Galicia', deps(fake));
    expect(result.session.step).toBe('card');
    expect(result.replies).toEqual([
      'Mandame foto o PDF del último resumen de tu Visa 📄',
    ]);
    expect(result.session.draft.cards).toHaveLength(1);
    expect(result.session.draft.cards[0]).toMatchObject({
      brand: 'visa',
      bank: 'Galicia',
    });
  });

  it('asks which card owns an unidentified statement instead of using the last card', async () => {
    const fake = new FakeExtractor();
    fake.enqueue(
      'parseCardStatement',
      {
        offTopic: false,
        commitments: [
          {
            kind: 'installment',
            description: 'Compra',
            amount: '10.00',
            currency: 'ARS',
            dueMonth: '2026-12-01',
            paid: false,
          },
        ],
      },
      { offTopic: true },
    );
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 5,
      step: 'card',
      path: 'full',
      draft: {
        ...base.draft,
        cards: [
          { key: 'visa-card', brand: 'visa', bank: 'Galicia' },
          { key: 'amex-card', brand: 'amex', bank: 'Santander' },
        ],
      },
    };
    const attachment = {
      kind: 'image' as const,
      fetchData: () => Promise.resolve(Buffer.from('statement')),
    };
    const asked = await say(session, 'resumen adjunto', deps(fake), [
      attachment,
    ]);
    expect(asked.session.step).toBe('card_identity');
    expect(asked.session.draft.commitments).toHaveLength(0);
    const resolved = await say(asked.session, 'Visa del Galicia', deps(fake));
    expect(resolved.session.draft.commitments[0]).toMatchObject({
      cardKey: 'visa-card',
    });
    expect(typeof resolved.session.draft.commitments[0].key).toBe('string');
  });

  it('reconciles two loans to separate expense entries, including a pending category', async () => {
    const fake = new FakeExtractor();
    fake.enqueue('parseLoan', {
      offTopic: false,
      label: 'Auto',
      monthlyPayment: '30000.00',
      currency: 'ARS',
      remainingInstallments: 8,
      adjusts: 'fixed',
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 5,
      step: 'loan_plan',
      path: 'full',
      draft: {
        ...base.draft,
        categories: [
          {
            key: 'pending-loan',
            name: 'Cuota de un préstamo',
            level: 'essential',
            custom: false,
          },
        ],
        scratch: {
          loan: {
            label: 'Hipoteca',
            monthlyPayment: '20000.00',
            currency: 'ARS',
            remainingInstallments: 20,
            adjusts: 'fixed',
          },
        },
      },
    };
    let state = (await say(session, 'Seguir', deps(fake))).session;
    state = (await say(state, 'Sí', deps(fake))).session;
    state = (await say(state, 'No tengo tarjetas', deps(fake))).session;
    state = (await say(state, 'Sí', deps(fake))).session;
    state = (await say(state, 'datos del préstamo', deps(fake))).session;
    state = (await say(state, 'Todavía no', deps(fake))).session;
    state = (await say(state, 'Seguir', deps(fake))).session;
    expect(state.draft.loans).toHaveLength(2);
    expect(
      new Set(state.draft.loans.map((loan) => loan.categoryKey)).size,
    ).toBe(2);
    expect(state.draft.details).toHaveLength(2);
    expect(
      state.draft.details.map((detail) => detail.occurrenceAmount),
    ).toEqual(['20000.00', '30000.00']);
    expect(state.draft.loans[0].categoryKey).toBe('pending-loan');
    expect(calculateCapacity(state.draft).essential).toBe('50000.00');
  });

  it('does not replace an auto-related insurance expense with a loan payment', async () => {
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 5,
      step: 'loan_plan',
      path: 'full',
      draft: {
        ...base.draft,
        categories: [
          {
            key: 'insurance',
            name: 'Seguro del auto',
            level: 'essential',
            custom: true,
          },
        ],
        details: [
          {
            categoryKey: 'insurance',
            occurrenceAmount: '12000.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
        ],
        scratch: {
          loan: {
            label: 'auto',
            monthlyPayment: '30000.00',
            currency: 'ARS',
            remainingInstallments: 8,
            adjusts: 'fixed',
          },
        },
      },
    };
    const saved = await say(session, 'Seguir', deps(new FakeExtractor()));
    expect(saved.session.draft.details[0].occurrenceAmount).toBe('12000.00');
    expect(saved.session.draft.loans[0].categoryKey).not.toBe('insurance');
    expect(saved.session.draft.categories.at(-1)).toMatchObject({
      name: 'Préstamo auto',
      level: 'essential',
    });
  });

  it('adds a missing expense, returns to stage 6, and recalculates totals', async () => {
    const fake = new FakeExtractor();
    fake.choice = 1;
    fake.enqueue('parseMissingItem', {
      offTopic: false,
      name: 'Cuota del club',
      level: 'essential',
    });
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '2500.00',
      paymentMethod: 'transfer',
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 6,
      step: 'missing_check',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'salary',
            label: 'Sueldo',
            amount: '10000.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
        ],
        categories: [
          {
            key: 'food',
            name: 'Comida',
            level: 'essential',
            custom: false,
          },
        ],
        details: [
          {
            categoryKey: 'food',
            occurrenceAmount: '3000.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
        ],
      },
    };
    const missing = await say(session, 'Me falta algo', deps(fake));
    expect(missing.session.step).toBe('missing');
    const added = await say(missing.session, 'Cuota del club', deps(fake));
    expect(added.session).toMatchObject({ stage: 4, step: 'detail' });
    expect(added.session.draft.categories).toHaveLength(2);
    const saved = await say(
      added.session,
      '2500 por transferencia',
      deps(fake),
    );
    expect(saved.session.step).toBe('confirm_stage');
    fake.choice = 0;
    const returned = await say(saved.session, 'Sí', deps(fake));
    expect(returned.session).toMatchObject({ stage: 6, step: 'missing_check' });
    const result = await say(returned.session, 'Está todo', deps(fake));
    expect(result.session.step).toBe('result');
    expect(result.replies[0]).toContain('Te quedan $4.500 por mes');
  });

  it('edits a same-name missing expense without duplicating its category', async () => {
    const fake = new FakeExtractor();
    fake.choice = 1;
    fake.enqueue('parseMissingItem', {
      offTopic: false,
      name: 'servicios',
      level: 'essential',
    });
    fake.enqueue('parseCategoryDetail', {
      offTopic: false,
      amount: '4500.00',
      paymentMethod: 'transfer',
    });
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 6,
      step: 'missing_check',
      draft: {
        ...base.draft,
        incomes: [
          {
            key: 'salary',
            label: 'Sueldo',
            amount: '10000.00',
            currency: 'ARS',
            isFixed: true,
            frequency: 'monthly',
          },
        ],
        categories: [
          {
            key: 'services',
            name: 'Servicios',
            level: 'essential',
            custom: false,
          },
        ],
        details: [
          {
            categoryKey: 'services',
            occurrenceAmount: '3000.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
        ],
      },
    };
    const missing = await say(session, 'Me falta algo', deps(fake));
    const editing = await say(missing.session, 'servicios', deps(fake));
    expect(editing.session).toMatchObject({ stage: 4, step: 'detail' });
    expect(editing.session.draft.categories).toHaveLength(1);
    expect(editing.session.draft.categories[0].key).toBe('services');
    const saved = await say(
      editing.session,
      '4500 por transferencia',
      deps(fake),
    );
    expect(saved.session.draft.categories).toHaveLength(1);
    expect(saved.session.draft.details).toHaveLength(1);
    expect(saved.session.draft.details[0]).toMatchObject({
      categoryKey: 'services',
      occurrenceAmount: '4500.00',
    });
  });

  it('gives a repeated loan label a distinct category name', async () => {
    const base = newSession('u', now, {});
    const session: SessionState = {
      ...base,
      stage: 5,
      step: 'loan_plan',
      path: 'full',
      draft: {
        ...base.draft,
        categories: [
          {
            key: 'first-loan',
            name: 'Préstamo auto',
            level: 'essential',
            custom: true,
          },
        ],
        details: [
          {
            categoryKey: 'first-loan',
            occurrenceAmount: '30000.00',
            currency: 'ARS',
            frequency: 'monthly',
            isFixed: true,
          },
        ],
        loans: [
          {
            key: 'loan-one',
            label: 'auto',
            monthlyPayment: '30000.00',
            currency: 'ARS',
            remainingInstallments: 8,
            asOfMonth: '2026-12-01',
            adjusts: 'fixed',
            paymentPlanAttached: false,
            categoryKey: 'first-loan',
          },
        ],
        scratch: {
          loan: {
            label: 'auto',
            monthlyPayment: '40000.00',
            currency: 'ARS',
            remainingInstallments: 12,
            adjusts: 'fixed',
          },
        },
      },
    };
    const saved = await say(session, 'Seguir', deps(new FakeExtractor()));
    expect(
      saved.session.draft.categories.map((category) => category.name),
    ).toEqual(['Préstamo auto', 'Préstamo auto 2']);
    expect(
      saved.session.draft.details.map((detail) => detail.occurrenceAmount),
    ).toEqual(['30000.00', '40000.00']);
  });
});
