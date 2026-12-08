import BigNumber from 'bignumber.js';
import { RECURRING_EXPENSE_SOURCES } from '@repo/shared-types';
import { calculateCapacity } from '../capacity';
import type {
  CapacityTotals,
  DraftCard,
  DraftCategory,
  SessionState,
} from '../onboarding.types';
import { normalizeOption, numberedOptions } from '../options';
import type { StageContext } from './shared';

type ExpenseKind = keyof typeof RECURRING_EXPENSE_SOURCES;
type CategoryOption = readonly [kind: ExpenseKind, label: string];

export const categoryRounds: readonly (readonly CategoryOption[])[] = [
  [
    ['housing', 'Alquiler o hipoteca'],
    ['building_fees', 'Expensas'],
    ['school', 'Colegio o universidad'],
    ['health', 'Prepaga u obra social'],
    ['insurance', 'Seguros'],
    ['loans', 'Cuota de un préstamo'],
    ['taxes', 'Impuestos'],
    ['caregiving', 'Cuidado de personas (niñera, cuidado de un familiar)'],
  ],
  [
    ['groceries', 'Súper y almacén'],
    ['utilities', 'Servicios (luz, gas, agua, internet, celular)'],
    ['transport', 'Transporte (nafta, SUBE, cochera)'],
    ['children', 'Hijos (ropa, actividades, útiles)'],
    ['pets', 'Mascotas'],
    ['pharmacy', 'Farmacia'],
    ['household', 'Hogar y limpieza'],
  ],
  [
    ['dining_delivery', 'Salidas y delivery'],
    ['clothing_personal_care', 'Ropa y cuidado personal'],
    ['subscriptions', 'Suscripciones (streaming, apps)'],
    ['sports_hobbies', 'Deporte y hobbies'],
    ['trips', 'Viajes y escapadas'],
    ['gifts', 'Regalos'],
    ['online_shopping', 'Compras online y caprichos'],
  ],
];

const categoryOptions: readonly CategoryOption[] = categoryRounds.flat();

export function findCategoryOption(name: string) {
  const normalized = normalizeOption(name);
  return categoryOptions.find(([kind, label]) =>
    [
      label,
      RECURRING_EXPENSE_SOURCES[kind],
      ...label.split(' (')[0].split(' o '),
    ].some((candidate) => normalizeOption(candidate) === normalized),
  );
}

export const intro =
  '¡Hola! Soy Norte 🧭 Vamos a armar tu punto de partida: cuánto entra, en qué se va y cuánto podés apartar para tus objetivos. Con eso armamos tu presupuesto. Para hacerlo bien, buscate un momento tranquilo, un café y tus números a mano. Tenés dos opciones: 🟢 Lo básico (unos 10 minutos): tus ingresos y tus gastos. 🔵 Todo hoy: lo básico y además tus tarjetas y préstamos. Para esto tené a mano el último resumen de cada tarjeta y los datos de tus préstamos.\n1) Lo básico ahora\n2) Todo hoy';

const playlistPrefix = 'Si querés, ponete esto de fondo 🎧';
export const playlist = (url: string) =>
  `${playlistPrefix} ${url} Arrancamos 👇`;
// The playlist is sent once when starting; repeating it on a derail would push the link again.
export const isReplayable = (text: string) => !text.startsWith(playlistPrefix);
export const askName = '¿Cómo te llamo?';
export const transparency =
  'Antes de arrancar, algo importante: hoy Norte no se conecta a tu banco ni a tus tarjetas. Trabaja con lo que vos le contás, y nadie puede mover tu plata desde acá. Cuanto más real sea lo que cargues, más útil va a ser lo que te devolvemos. No hay números buenos ni malos y nadie te juzga: la idea es que hagas foco y llegues a lo que te propusiste.\n1) Entendido, sigamos';
export const incomeIntro =
  'Empecemos por lo que entra 💰 Contame tu ingreso principal: cuánto cobrás en mano por mes, qué día y si es fijo o cambia. Ejemplo: "1.200.000, el 5 de cada mes, fijo"';
export const incomeReceived = '¿Ya cobraste este mes?\n1) Sí\n2) Todavía no';
export const incomeMore =
  '¿Tenés algún otro ingreso? Por ejemplo: un alquiler que cobrás, honorarios, changas, aguinaldo, bonos, una cuota alimentaria.\n1) No, es el único\n2) Sí, sumar otro';
export const categoriesIntro =
  'Ahora vamos con lo que sale 💸 Primero elegimos tus categorías y después les ponemos números. Con esto armamos tu presupuesto. Te voy a mostrar listas. Respondé con los números de las que tengas (ejemplo: 1, 3, 4). Si falta alguna, escribila.';
const roundCopy = [
  'Ronda 1 — 🔒 Lo que sí o sí tenés que pagar\nEmpecemos por lo que no se negocia: lo que pagás sí o sí, según tu vida.',
  'Ronda 2 — 🔽 Lo que podés reducir con tus decisiones\nAhora, gastos que no podés dejar pero sí achicar con tus decisiones. Por ejemplo, el súper: no es lo mismo comprar en el almacén del barrio que en un mayorista, o cambiar de marca. Elegí solo las que son parte de tu vida: esto es a tu medida, para ayudarte a vos.',
  'Ronda 3 — ✂️ Tus gustitos (sé sincero 😉)\nY por último, los gustitos: lo que disfrutás y que, si hiciera falta, podrías cortar. Marcá solo los tuyos, así el presupuesto tiene sentido para vos.',
];
export const categoryRound = (index: number) =>
  `${roundCopy[index]}\n${numberedOptions(categoryRounds[index].map(([, label]) => label))}`;
export const detailsIntro =
  'Ahora les ponemos números. Te voy a nombrar cada categoría y me contás cuánto, cada cuánto y cómo la pagás.';
const levels = {
  essential: ['🔒', 'lo que sí o sí pagás'],
  reducible: ['🔽', 'reducible'],
  treat: ['✂️', 'gustito'],
} as const;
export const detailQuestion = ({ name, level }: DraftCategory) => {
  const [icon, label] = levels[level];
  const question =
    level === 'essential'
      ? '¿cuánto y cómo la pagás? Ejemplo: "85 mil por mes, débito automático de la Visa"'
      : '¿cuánto se te va más o menos por mes, y cómo lo pagás?';
  return `${icon} ${name} (${label}): ${question}`;
};
export const detailMax =
  '¿Querés ponerle un máximo por mes?\n1) Así está bien\n2) Bajar 10 %\n3) Otro número';
export const cardPrompt = (card?: DraftCard) =>
  `Mandame foto o PDF del último resumen de tu ${card ? cardBrand(card.brand) : 'tarjeta'} 📄${card ? '' : ' Si no tenés, decime “no tengo tarjetas”.'}`;
const cardBrand = (brand: DraftCard['brand']) =>
  ({ visa: 'Visa', master: 'Master', amex: 'Amex', other: 'tarjeta' })[brand];
export const statementStatus =
  '¿Ya lo pagaste o está por pagar?\n1) Ya lo pagué\n2) Está por pagar';
export const postClose =
  '¿Gastaste con esta tarjeta desde el cierre hasta hoy? Mandame captura de los movimientos o decime más o menos cuánto.';
export const loanAmount =
  'Contame de tu préstamo:\n1. ¿Cuánto pagás de cuota por mes?';
export const loanRemaining =
  '2. ¿Cuántas cuotas te faltan? (o "voy por la 12 de 36")';
export const loanAdjustmentOptions = [
  'Siempre igual',
  'Se ajusta (UVA o tasa variable)',
  'No sé',
];
export const loanAdjustment = `3. ¿La cuota es siempre igual o se ajusta?\n${numberedOptions(loanAdjustmentOptions)}`;
export const loanPaid = '¿Ya pagaste la de este mes?\n1) Sí\n2) Todavía no';
export const loanPlan =
  'Si tenés el plan de pagos, mandame una foto y lo cargo exacto. Si no, con esto alcanza.\n1) Adjuntar plan\n2) Seguir';
export const missingCheck =
  'Antes de cerrar: ¿seguro que no te olvidaste de nada? Esto va a ser la base de tus presupuestos y de tus proyectos. Pensá también en compromisos que no son de todos los meses pero que ya conocés: patente, seguro anual, matrícula del colegio, impuestos anuales. Si los sabés, sumalos; si no, seguimos.\n1) Está todo\n2) Me falta algo';
export const deficit = (capacity?: string) =>
  `Ojo: con lo que cargaste, sale más de lo que entra (${money(capacity)} por mes). ¿Falta algún ingreso o algún gasto quedó alto?\n1) Revisar ingresos\n2) Revisar gastos\n3) Es así`;
export const closingPhoto = (totals?: CapacityTotals) =>
  `Esta es tu foto de hoy 📸\nEntra: ${money(totals?.income)}\n🔒 Lo que sí o sí pagás: ${money(totals?.essential)}\n🔽 Lo que podés reducir (máximo): ${money(totals?.reducibleMax)}\n✂️ Tus gustitos (máximo): ${money(totals?.treatMax)}\nTe quedan ${money(totals?.capacity)} por mes para tus objetivos. Es una foto de tu punto de partida. Con lo que vayas cargando día a día la vamos a ir afinando, y siempre la podés actualizar. ¿La tomamos como tu punto de partida?\n1) Sí, es mi punto de partida\n2) Quiero ajustar algo`;
export const handoff = (capacity: string) =>
  `¡Listo tu punto de partida! 🧭 Ya podés ver todo en tu tablero: {{DASHBOARD_URL}} ¿Para qué querés usar esos ${money(capacity)}? Carguemos tu primer objetivo.\n1) Cargar objetivo\n2) Más tarde`;
export const cardsOffer =
  '¿Cargamos tus tarjetas? Tené a mano el resumen\n1) Ahora\n2) Más tarde';

export const clarification = {
  confirmAmount: '¿Confirmás este monto?',
  correctAmount: 'Decime el monto correcto.',
  incomeMonths: '¿En qué meses cobrás ese ingreso?',
  otherIncome: 'Contame cuánto, cuándo y si es fijo o cambia.',
  incomeFrequency: 'Contame cuánto cobrás y con qué frecuencia.',
  incomeAmount: '¿Cuánto cobrás normalmente por mes?',
  incomeNotFound: 'No encontré el ingreso a corregir.',
  pendingIncomeNotFound: 'No encontré el ingreso pendiente. Contame de nuevo.',
  maxOther: '¿Qué otro número querés poner como máximo mensual?',
  cardIdentity:
    '¿Qué tarjeta usás? Decime marca y banco (por ejemplo, Visa del Galicia).',
  expense: '¿Cuánto se te va por mes y cómo lo pagás?',
  roughAmount: '¿Aunque sea a ojo?',
  missingExpense: '¿Qué te falta sumar?',
  fxUnavailable:
    'Ahora no podemos obtener la cotización del dólar. Probemos más tarde.',
  correction: '¿Qué querés corregir?',
  partialCorrection:
    'Apliqué los cambios identificados; alguno no coincidió con un dato cargado.',
  unmatchedCorrection:
    'No pude identificar qué dato cambiar. Decime qué ingreso, gasto, tarjeta o préstamo querés corregir.',
};
export const cardName = (card: DraftCard) =>
  `${cardBrand(card.brand)} del ${card.bank}`;
export const paymentOptions = [
  'Efectivo',
  'Transferencia',
  'Débito',
  'Tarjeta',
];
export const howToPay = (name?: string) =>
  `¿Cómo pagás${name ? ` ${name}` : ''}?\n${numberedOptions(paymentOptions)}`;
export const expenseAmount = (name?: string) =>
  `¿Cuánto se te va por mes en ${name ?? 'esta categoría'}?`;
export const chooseCardPrompt = (cards: DraftCard[]) =>
  `¿Cuál tarjeta?\n${numberedOptions([...cards.map(cardName), 'Otra'])}`;
export const statementIdentity = (cards: DraftCard[]) =>
  cards.length
    ? `¿De qué tarjeta es el resumen?\n${numberedOptions(cards.map(cardName))}`
    : 'Decime la marca y el banco de la tarjeta (por ejemplo, Visa del Galicia).';
export const matchStatement = (description: string, categories: string[]) =>
  `¿Cuál corresponde a “${description}”?\n${numberedOptions([...categories, 'Ninguno'])}`;
export const hasLoan = '¿Tenés algún préstamo?\n1) Sí\n2) No';
export const cardMore = '¿Tenés otra tarjeta o préstamo?\n1) Sí\n2) No';
export const adjustOptions = [
  'Ingresos',
  'Categorías',
  'Gastos',
  'Tarjetas y préstamos',
];
export const adjustPrompt = `¿Qué etapa querés ajustar?\n${numberedOptions(adjustOptions)}`;
export const correctedIncomeMonths = (label: string) =>
  `Para guardar la corrección de ${label}, ¿en qué meses cobrás ese ingreso?`;
export const namedIncomeReceived = (label: string) =>
  `¿Ya cobraste este mes por ${label}?\n1) Sí\n2) Todavía no`;
export const cardsLoaded = 'Listo, ya cargué tus tarjetas y préstamos.';
export const cardsDeclined = 'Dale, cuando quieras lo retomamos.';
export const idleReminder = '¿Seguimos donde quedamos?\n1) Seguimos';
export const retryReminder = 'Retomamos donde quedamos.';
export const technicalError =
  'Tuve un problema técnico, probá de nuevo en un ratito.';
export const postCloseAmount =
  'Mandame captura de los movimientos o decime más o menos cuánto.';

const monthName = (date: string) =>
  new Date(date).toLocaleDateString('es-AR', {
    month: 'long',
    timeZone: 'UTC',
  });
const money = (amount = '0', currency = '$') => {
  const [whole, cents] = amount.replace(/^-/, '').split('.');
  return `${amount.startsWith('-') ? '−' : ''}${currency}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${Number(cents) ? `,${cents}` : ''}`;
};

export const confirmOptions = ['Sí', 'Corregir'];
export const stageSummaries: Record<number, (session: SessionState) => string> =
  {
    2: ({ draft }) => {
      const monthly = draft.incomes.filter(
        (item) => item.frequency === 'monthly',
      );
      const entries = monthly.map((item) => {
        const amount =
          item.currency === 'USD' && draft.summaryFx
            ? money(
                new BigNumber(item.amount).times(draft.summaryFx).toFixed(2),
              )
            : money(item.amount, item.currency === 'USD' ? 'US$' : '$');
        return `${item.label}: ${amount}${item.payDay ? `, el día ${item.payDay}` : ''}, ${item.isFixed ? 'fijo' : 'variable'}`;
      });
      const extras = draft.incomes
        .filter((item) => item.frequency !== 'monthly')
        .map(
          (item) =>
            `${item.label.toLocaleLowerCase('es')}${item.expectedMonths?.length ? ` en ${item.expectedMonths.map(monthName).join(' y ')}` : ''}`,
        );
      const totals = calculateCapacity(draft, draft.summaryFx);
      const usd = monthly.filter((item) => item.currency === 'USD');
      const unconverted =
        usd.length && !draft.summaryFx
          ? ` + ${money(BigNumber.sum(...usd.map((item) => item.amount)).toFixed(2), 'US$')}`
          : '';
      return confirm(
        `En total te entran ${money(totals.income)}${unconverted} por mes: ${entries.map((item) => `· ${item}`).join(' ')}${extras.length ? ` Más ${extras.join(' · ')}.` : ''} ¿Está bien?`,
      );
    },
    3: ({ draft }) => {
      const groups = Object.entries(levels).flatMap(([level, [icon]]) => {
        const names = draft.categories
          .filter((item) => item.level === level)
          .map((item) => item.name);
        return names.length ? [`${icon} ${names.join(', ')}`] : [];
      });
      return confirm(
        `Tus categorías: ${groups.join(' · ') || 'ninguna'}. ¿Así?`,
      );
    },
    4: ({ draft }) => {
      const totals = calculateCapacity(draft, draft.summaryFx);
      const usd = draft.summaryFx
        ? undefined
        : calculateCapacity({
            ...draft,
            details: draft.details
              .filter((item) => item.currency === 'USD')
              .map((item) => ({ ...item, currency: 'ARS' })),
          });
      const total = (key: 'essential' | 'reducibleMax' | 'treatMax') =>
        `${money(totals[key])}${usd && Number(usd[key]) ? ` + ${money(usd[key], 'US$')}` : ''}`;
      return confirm(
        `🔒 ${total('essential')} · 🔽 ${total('reducibleMax')} · ✂️ ${total('treatMax')}. ¿Está bien?`,
      );
    },
    5: ({ draft, lastInboundAt, startedAt }) => {
      const now = lastInboundAt ?? startedAt;
      const monthAt = (offset: number, from = now) =>
        new Date(
          Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + offset, 1),
        );
      const total = (offset: number) => {
        const month = monthAt(offset).toISOString().slice(0, 7);
        const rows = draft.commitments.filter(
          (item) => !item.paid && item.dueMonth.startsWith(month),
        );
        const balances = new Set(
          rows
            .filter((item) => item.kind === 'statement_balance')
            .map((item) => item.cardKey),
        );
        let ars = new BigNumber(0),
          usd = new BigNumber(0);
        for (const item of rows) {
          if (item.kind === 'installment' && balances.has(item.cardKey))
            continue;
          if (item.currency === 'USD') usd = usd.plus(item.amount);
          else ars = ars.plus(item.amount);
        }
        if (draft.summaryFx)
          return money(ars.plus(usd.times(draft.summaryFx)).toFixed(2));
        return `${money(ars.toFixed(2))}${usd.isZero() ? '' : ` + ${money(usd.toFixed(2), 'US$')}`}`;
      };
      const ends = draft.loans
        .filter((item) => item.remainingInstallments)
        .map((item) => {
          const end = monthAt(
            item.remainingInstallments! -
              (item.paidMonth === item.asOfMonth ? 0 : 1),
            new Date(item.asOfMonth),
          );
          return `${monthName(end.toISOString())} de ${end.getUTCFullYear()}`;
        });
      return confirm(
        `Tus tarjetas te comprometen ${total(0)} este mes y ${total(1)} el que viene.${ends.length ? ` ${ends.length === 1 ? 'Tu préstamo termina' : 'Tus préstamos terminan'} en ${ends.join(' y ')}.` : ''} ¿Está bien?`,
      );
    },
  };
const confirm = (message: string) =>
  `${message}\n${numberedOptions(confirmOptions)}`;

export const confirmAmountPrompt = (question: string) =>
  `${question}\n1) Sí, está bien\n2) Corregir`;

export const amountConfirmation = (ctx: StageContext) =>
  ctx.choice(ctx.input, ['Sí, está bien', 'Corregir'], ctx.deps.extractor);
