// Frozen cross-lane contract for the onboarding bot. See docs/onboarding-bot-design.md.

export type Currency = 'ARS' | 'USD';
export type Level = 'essential' | 'reducible' | 'treat';
export type Path = 'basic' | 'full';
export type PaymentMethod = 'cash' | 'transfer' | 'debit' | 'card';
export type ExpenseFrequency = 'monthly' | 'bimonthly' | 'quarterly' | 'annual';
export type IncomeFrequency = 'monthly' | 'semiannual' | 'once';
/** Decimal string, e.g. "1200000.00". Never JS floats for money. */
export type Money = string;

export type DraftIncome = {
  key: string;
  label: string;
  amount: Money;
  currency: Currency;
  isFixed: boolean;
  frequency: IncomeFrequency;
  payDay?: number;
  /** YYYY-MM-01 months for semiannual/once incomes (aguinaldo, bonos). */
  expectedMonths?: string[];
  /** YYYY-MM-01 month already received, when applicable. */
  receivedMonth?: string;
  kind?:
    | 'salary'
    | 'rent'
    | 'independent'
    | 'bonus'
    | 'family_support'
    | 'occasional_work'
    | 'uncategorized';
};

export type DraftCategory = {
  key: string;
  standardKey?: string;
  name: string;
  level: Level;
  custom: boolean;
};

export type DraftCard = {
  key: string;
  brand: 'visa' | 'master' | 'amex' | 'other';
  bank: string;
  closingDay?: number;
  dueDay?: number;
};

export type DraftCategoryDetail = {
  categoryKey: string;
  /** Missing when the user insisted on "no sé": category stays pending. */
  occurrenceAmount?: Money;
  currency: Currency;
  frequency: ExpenseFrequency;
  isFixed: boolean;
  paymentMethod?: PaymentMethod;
  cardKey?: string;
  dueDay?: number;
  /** Monthly max; reducible/treat only. Defaults to monthly-normalized estimate. */
  maxAmount?: Money;
};

export type DraftCardCommitment = {
  key?: string;
  cardKey: string;
  kind: 'statement_balance' | 'installment' | 'post_close';
  description: string;
  installmentNumber?: number;
  installmentTotal?: number;
  amount: Money;
  currency: Currency;
  dueMonth: string;
  statementMonth?: string;
  paid: boolean;
};

export type DraftCardMatch = {
  commitmentIndex: number;
  categoryKey: string;
  status: 'matched' | 'user_confirmed' | 'rejected';
};

export type DraftLoan = {
  key: string;
  label?: string;
  monthlyPayment: Money;
  currency: Currency;
  remainingInstallments?: number;
  asOfMonth: string;
  adjusts: 'fixed' | 'adjusts' | 'unknown';
  paidMonth?: string;
  paymentPlanAttached: boolean;
  /** Stage-3 essential category carrying this payment, so it enters capacity once. */
  categoryKey?: string;
};

export type Draft = {
  name?: string;
  lastReplies?: string[];
  summaryFx?: Money;
  confirmedStages: number[];
  incomes: DraftIncome[];
  categories: DraftCategory[];
  details: DraftCategoryDetail[];
  cards: DraftCard[];
  commitments: DraftCardCommitment[];
  matches: DraftCardMatch[];
  loans: DraftLoan[];
  /** Stage-local scratch (current question, pending clarification, etc.). Owned by stages. */
  scratch?: Record<string, unknown>;
  preview?: { revision: number; fxUsdArs?: Money; totals: CapacityTotals };
};

export type CapacityTotals = {
  income: Money;
  essential: Money;
  reducibleMax: Money;
  treatMax: Money;
  capacity: Money;
  pendingCategoryKeys: string[];
};

export type SessionState = {
  userId: string;
  revision: number;
  path: Path | null;
  stage: number;
  step: string;
  mode: 'initial' | 'cards_followup';
  status: 'active' | 'completed';
  draft: Draft;
  startedAt: Date;
  completedAt: Date | null;
  lastInboundAt: Date | null;
  lastPromptAt: Date | null;
  nudgeCount: number;
  cardsOffer: 'none' | 'sent' | 'accepted' | 'declined';
  cardsOfferSentAt: Date | null;
  playlistToken: string;
};

export type InboundMessage = {
  id: string;
  text: string;
  attachments: {
    kind: 'image' | 'file';
    mimeType?: string;
    fetchData: () => Promise<Buffer>;
  }[];
};

export type OnboardingEvent =
  | 'invitacion_enviada'
  | 'camino_elegido'
  | 'playlist_click'
  | 'etapa_iniciada'
  | 'etapa_confirmada'
  | 'etapa_corregida'
  | 'onboarding_cortado'
  | 'onboarding_retomado'
  | 'punto_de_partida_confirmado'
  | 'dashboard_abierto'
  | 'primer_objetivo_iniciado';

export type MachineResult = {
  session: SessionState;
  replies: string[];
  events: { name: OnboardingEvent; props?: Record<string, unknown> }[];
  publish?: 'baseline' | 'cards';
  /** 'pass' = message not for onboarding (e.g. unrelated reply to a cards offer); goes to norteAgent. */
  outcome: 'handled' | 'pass';
};

/** Input for publishBaseline; built from Draft + preview by the service. */
export type BaselinePublish = {
  session: SessionState;
  cutoverMonth: string;
  totals: CapacityTotals;
  fxUsdArs?: Money;
  durationSeconds: number;
  finalReply: string;
};
