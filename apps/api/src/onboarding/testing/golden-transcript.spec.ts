import { expect, it } from 'vitest';
import { cronText, newSession, start, step } from '../onboarding.machine';
import type { InboundMessage } from '../onboarding.types';
import { FakeExtractor } from './fake-extractor';
import { isReplayable } from '../stages/copy';

const now = new Date('2026-12-04T12:00:00Z');
const statement: InboundMessage['attachments'] = [
  { kind: 'file', fetchData: () => Promise.resolve(Buffer.from('statement')) },
];

async function conversation(extractor: FakeExtractor, name?: string) {
  const deps = {
    extractor,
    now,
    fx: { usdArs: () => Promise.resolve('1000') },
    playlistUrl: 'https://norte.example/r/playlist',
  };
  let result = await start(newSession('user', now, { name }), deps);
  const history: string[] = [];
  const record = (replies: string[]) => {
    history.push(
      ...replies.map(
        (text) =>
          `Norte: ${text.replace('{{DASHBOARD_URL}}', 'https://norte.example/app')}`,
      ),
    );
  };
  record(result.replies);
  return {
    async say(text: string, attachments: InboundMessage['attachments'] = []) {
      history.push(`Usuario: ${text}`);
      result = await step(
        result.session,
        { id: String(history.length), text, attachments },
        deps,
      );
      record(result.replies);
      return result;
    },
    result: () => result,
    nextDay() {
      history.push('[Al día siguiente]');
      record([cronText('cards_offer', result.session)]);
    },
    transcript: () => `${history.join('\n\n')}\n`,
  };
}

it('matches Lo básico through handoff and the next-day offer', async () => {
  const fake = new FakeExtractor();
  fake.enqueue('parseName', { offTopic: false, name: 'Ana' });
  fake.enqueue(
    'parseIncome',
    {
      offTopic: false,
      label: 'Sueldo',
      amount: '1200000',
      payDay: 5,
      isFixed: true,
    },
    {
      offTopic: false,
      label: 'Alquiler de un depto',
      amount: '150000',
      isFixed: false,
    },
    {
      offTopic: false,
      label: 'Aguinaldo',
      amount: '600000',
      frequency: 'semiannual',
    },
  );
  fake.enqueue(
    'parseCategorySelection',
    { offTopic: false, categories: [4] },
    { offTopic: false, categories: [1] },
    { offTopic: false, categories: [1, 'Cerámica'] },
  );
  fake.enqueue(
    'parseCategoryDetail',
    { offTopic: false, amount: '520000', paymentMethod: 'debit' },
    { offTopic: false, amount: '366666.67', paymentMethod: 'transfer' },
    { offTopic: false, amount: '60000', paymentMethod: 'cash' },
    { offTopic: false, amount: '140000', paymentMethod: 'transfer' },
  );
  const chat = await conversation(fake);
  for (const message of [
    'Lo básico ahora',
    'Ana',
    'Entendido, sigamos',
    '1.200.000, el 5 de cada mes, fijo',
    'Sí',
    'Sí, sumar otro',
    'Alquiler de un depto, 150.000, variable',
    'Todavía no',
    'Sí, sumar otro',
    'Aguinaldo de 600.000',
    'Junio y diciembre',
    'Todavía no',
    'No, es el único',
    'Sí',
    '4',
    '1',
    '1 y Cerámica',
    'Sí',
  ])
    await chat.say(message);
  expect(chat.result().session).toMatchObject({ stage: 4, step: 'detail' });
  for (const message of [
    '520.000 por débito',
    '366.666,67 por transferencia',
    'Bajar 10 %',
    '60.000 en efectivo',
    'Así está bien',
    '140.000 por transferencia',
    'Así está bien',
    'Sí',
    'Está todo',
    'Sí, es mi punto de partida',
  ])
    await chat.say(message);
  expect(chat.result().publish).toBe('baseline');
  expect(chat.result().session.draft.preview?.totals.capacity).toBe(
    '300000.00',
  );
  chat.nextDay();
  await expect(chat.transcript()).toMatchFileSnapshot(
    './__transcripts__/lo-basico.txt',
  );
});

it('matches Todo hoy through card identity, statement, loan, and handoff', async () => {
  const fake = new FakeExtractor();
  fake.enqueue('parseIncome', {
    offTopic: false,
    label: 'Sueldo',
    amount: '1000000',
    payDay: 5,
  });
  fake.enqueue(
    'parseCategorySelection',
    { offTopic: false, categories: [4] },
    { offTopic: false, categories: [] },
    { offTopic: false, categories: [] },
  );
  fake.enqueue(
    'parseCategoryDetail',
    { offTopic: false, amount: '85000' },
    { offTopic: true },
  );
  fake.enqueue('parseCardStatement', {
    offTopic: false,
    commitments: [
      {
        kind: 'statement_balance',
        description: 'Resumen',
        amount: '90000',
        currency: 'ARS',
        dueMonth: '2026-12-01',
        paid: false,
      },
      {
        kind: 'installment',
        description: 'Cuota de heladera',
        amount: '12000',
        currency: 'ARS',
        dueMonth: '2027-01-01',
        paid: false,
      },
    ],
  });
  fake.enqueue('parsePostClose', { offTopic: false, amount: '8000' });
  fake.enqueue(
    'parseLoan',
    { offTopic: false, monthlyPayment: '50000' },
    { offTopic: false, remainingInstallments: 15 },
  );
  const chat = await conversation(fake, 'Ana');
  for (const message of [
    'Todo hoy',
    'Entendido, sigamos',
    '1.000.000, el 5 de cada mes, fijo',
    'Sí',
    'No, es el único',
    'Sí',
    '4',
    'Ninguna',
    'Ninguna',
    'Sí',
    '85 mil por mes',
    'Tarjeta',
    'Visa del Galicia',
    'Sí',
  ])
    await chat.say(message);
  expect(chat.result().session).toMatchObject({ stage: 5, step: 'card' });
  await chat.say('[PDF del resumen]', statement);
  expect(chat.result().session.step).toBe('card_identity');
  const identified = await chat.say('Visa del Galicia');
  expect(identified.session.step).toBe('statement_status');
  expect(identified.session.draft.commitments).toHaveLength(2);
  for (const message of [
    'Está por pagar',
    'Gasté unos 8 mil',
    'Sí',
    '50 mil por mes',
    'Me faltan 15 cuotas',
    '1',
    'Sí',
    'Seguir',
    'No',
    'Sí',
    'Está todo',
    'Sí, es mi punto de partida',
  ])
    await chat.say(message);
  expect(chat.result().publish).toBe('baseline');
  expect(chat.result().session.draft.loans).toHaveLength(1);
  await expect(chat.transcript()).toMatchFileSnapshot(
    './__transcripts__/todo-hoy.txt',
  );
});

it('repeats the exact messages after an unexpected reply, command or attachment', async () => {
  const fake = new FakeExtractor();
  fake.enqueue('parseIncome', { offTopic: true });
  const chat = await conversation(fake, 'Ana');
  const prompt = (await chat.say('Lo básico ahora')).replies.filter(
    isReplayable,
  );
  expect((await chat.say('café 3500')).replies).toEqual(prompt);
  expect((await chat.say('/help')).replies).toEqual(prompt);
  expect((await chat.say('[PDF inesperado]', statement)).replies).toEqual(
    prompt,
  );
  const income = (await chat.say('Entendido, sigamos')).replies;
  expect((await chat.say('¿Va a llover?')).replies).toEqual(income);
  await expect(chat.transcript()).toMatchFileSnapshot(
    './__transcripts__/fuera-del-flujo.txt',
  );
});
