# Onboarding bot — technical design

Implements `docs/onboarding-refactor.md` (product spec + "Decisiones de implementación"). This file owns module layout and cross-lane interfaces. Reviewed by oracle (pre-dispatch); revisions folded in.

## Module

`apps/api/src/onboarding/` (Nest feature module `OnboardingModule`, exports `OnboardingService`). Channel sending stays outside the engine.

| File | Owns |
| :-- | :-- |
| `onboarding.schema.ts` | New tables. Re-exported from `src/database/schema.ts` |
| `onboarding.repository.ts` | Session load/save (revision-checked), `publishBaseline` tx, `publishCards` tx, outbox |
| `onboarding.machine.ts` | Pure engine: `(session, input, deps) -> MachineResult`. No DB, no channel |
| `stages/*.ts` | One file per stage (0–6): copy, steps, draft shape, summary |
| `options.ts` | Numbered-option rendering + matching (`"1"`, `"1)"`, label text, emoji/accents-insensitive) |
| `extractor.ts` | `OnboardingExtractor` (Mastra Agent + `structuredOutput`, zod, short prompts) |
| `capacity.ts` | Savings-capacity + monthly normalization (BigNumber, pure) |
| `fx.service.ts` | dolarapi.com MEP quote, daily cache; no quote → USD totals can't be confirmed (bot asks to retry later) |
| `onboarding.service.ts` | load session → machine per message → persist with outbox → deliver outbox → PostHog |
| `onboarding.cron.ts` | `@Cron('*/15 * * * *')`: nudge rules + outbox retry |
| `onboarding.controller.ts` | `GET /r/playlist/:token` → `playlist_click`, 302 to `PLAYLIST_URL` (env, optional) |

## Drafts, not live rows

Every stage's answers live in `onboarding_sessions.draft` (jsonb, all stages, plus `confirmedStages: number[]`). Nothing touches financial tables until stage 6 confirm. Corrections edit the draft. Deselecting a stage-3 category drops its stage-4 detail. Stage 6 preview stores `preview: { revision, fxQuote, totals }`; confirm requires the same revision.

`publishBaseline` — **one transaction**: check session revision → upsert profile → cutover legacy recurring rows → insert incomes/expenses/categories/intents/loans (+cards if path=full) → insert `onboarding_baselines` (`UNIQUE(user_id)`, snapshot by value incl. totals shown, FX quote, dates, installments) → profile `onboarding_completed=true`, `planned_monthly_contribution=max(capacity,0)` → session `status='completed'` + outbox reply. Duplicate confirm → unique violation → treated as already done.

`publishCards` (stage-5 follow-up for basic users) — one tx, never touches the baseline.

## Data model (Drizzle migration in `apps/api/drizzle/`)

New tables (`user_id text` = Clerk id):

- `onboarding_sessions` (PK `user_id`): `revision` int, `path` ('basic'|'full'|null), `stage` int, `step` varchar, `mode` ('initial'|'cards_followup'), `status` ('active'|'completed'), `draft` jsonb, `outbox` jsonb (pending replies `{id,text}[]`), `processed_message_ids` text[] (last ~50, dedupe), `started_at`, `completed_at`, `last_inbound_at`, `last_prompt_at` (set only after successful delivery), `nudge_count`, `cards_offer` ('none'|'sent'|'accepted'|'declined'), `cards_offer_sent_at`, `playlist_token` uuid, timestamps.
- `budget_categories`: `id`, `user_id`, `standard_key` nullable, `name`, `normalized_name`, `level` ('essential'|'reducible'|'treat'), `custom`, `visible`, `pending_amount`. Unique (user_id, normalized_name). Pending categories have no expense row.
- `credit_cards`: `id`, `user_id`, `brand` ('visa'|'master'|'amex'|'other'), `bank`, `closing_day`, `due_day`, timestamps.
- `card_commitments`: `id`, `card_id`, `kind` ('statement_balance'|'installment'|'post_close'), `description`, `installment_number`, `installment_total`, `amount`, `currency`, `due_month` date, `statement_month` date, `paid` bool. Statement payments are never category expenses.
- `card_declared_matches`: `commitment_id`, `expense_id`, `status` ('matched'|'user_confirmed'|'rejected'). Ambiguous → bot asks; unmatched statement lines are informational only (not expenses).
- `loans`: `id`, `user_id`, `expense_id` (the single essential "Cuota de un préstamo" expense, so it enters capacity once), `monthly_payment`, `currency`, `remaining_installments`, `as_of_month` date, `adjusts` ('fixed'|'adjusts'|'unknown'), `paid_month` date nullable (month whose installment is paid), `payment_plan_attached`.
- `onboarding_baselines`: insert-only, `UNIQUE(user_id)`: `confirmed_at`, `income_total`, `essential_total`, `reducible_max_total`, `treat_max_total`, `savings_capacity` (signed), `fx_usd_ars` nullable, `snapshot` jsonb, `duration_seconds`.
- `declared_intents`: `id`, `user_id`, `category_id`, `estimated_amount`, `max_amount`, `difference`, `created_at`.

Extensions (nullable; legacy rows stay valid):

- `incomes`: `end_month`, `pay_day`, `is_fixed`, `frequency` ('monthly'|'semiannual'|'once'), `received_month` date nullable.
- `expenses`: `category_id`, `level`, `estimated_amount`, `occurrence_amount`, `frequency` ('monthly'|'bimonthly'|'quarterly'|'annual'), `payment_method` ('cash'|'transfer'|'debit'|'card'), `card_id`, `is_fixed`, `due_day`.
- Relax `expenses_end_month_check` to `end_month >= effective_month` (empty range allowed for cutover); same rule for incomes.

### Money semantics (downstream readers unchanged)

- `amount` on published recurring rows = **monthly plan amount in row currency**: essentials = occurrence ÷ months-per-frequency (stored raw in `occurrence_amount` + `frequency` + `due_day`); reducible/treat = the monthly **max** (estimate in `estimated_amount` and `declared_intents`). Never divide a monthly max by frequency.
- Aguinaldo/bonus: one-off income rows (`recurring=false`) in their expected months; excluded from capacity. Variable income: declared normal-month amount, `is_fixed=false`.
- Existing `getMonthlyFinancialSummary` keeps summing `amount`; L1 adds `end_month` handling for recurring incomes.
- Capacity uses the pinned MEP quote; existing readers still use `PLANNING_ARS_PER_USD` (known issue).

### Existing users (cutover)

On publish, legacy rows with `recurring=true` and (`end_month is null or end_month > cutoverMonth`) get `end_month = cutoverMonth` (current month). One-off rows and history untouched. No `superseded_at`, no deletes. ID-based edits keep working.

## "Locked" and routing

```ts
type Route = 'onboarding' | 'agent';
OnboardingService.route(userId): Promise<Route>
```
- `onboarding` when no baseline, or `mode='cards_followup'` active, or `cards_offer='sent'` and the message answers it (1/Ahora/2/Más tarde — `handle` returns `'pass'` for anything else, which then goes to the agent and marks offer declined).
- `handle(userId, batch, post) -> 'handled' | 'pass'`.
- Web/API gate = baseline exists. `GET /profile` exposes baseline readiness independent of goals; `/app` layout (not just index) gates children; a confirmed user with zero goals gets a goal-free home.
- Notifications cron skips users with `route='onboarding'`.

## Engine interfaces

```ts
type InboundMessage = { id: string; text: string; attachments: { kind: 'image' | 'file'; mimeType?: string; fetchData: () => Promise<Buffer> }[] };
type MachineResult = {
  session: SessionState;
  replies: string[];
  events: { name: OnboardingEvent; props?: Record<string, unknown> }[];
  publish?: 'baseline' | 'cards';
};
interface OnboardingService {
  route(userId: string): Promise<'onboarding' | 'agent'>;
  start(userId: string, opts: { name?: string }, post: (t: string) => Promise<unknown>): Promise<void>; // idempotent
  handle(userId: string, batch: InboundMessage[], post: (t: string) => Promise<unknown>): Promise<{ consumed: string[] }>; // dispatch only unconsumed messages to the agent
  runCron(now: Date, send: (userId: string, text: string) => Promise<void>): Promise<void>;
}
```

- Batch (`ctx.skipped` + message) processed in order; message ids deduped via `processed_message_ids` in the same revision-checked write. Revision conflict → reload and retry once.
- Persist (session + outbox) first, then deliver; on delivery success remove from outbox and set `last_prompt_at`. Cron retries undelivered outbox. Money writes happen only in `publish*` tx, guarded by revision/unique, so replays are safe.
- Lazy init: first linked inbound with no session creates it (link-time `start` is best-effort).
- Each stage: `enter(ctx) -> replies`, `onInput(ctx, input) -> MachineResult`. Shared confirm step: summary + `1) Sí 2) Corregir`. Corregir → free text → `extractor.applyCorrection` → re-show summary.
- Off-topic input, unmatched choices, slash commands, unexpected attachments and non-transport extraction failures → repeat the last messages for the current step verbatim.
- "1) Seguimos" after a nudge replays the interrupted prompt.

## Extractor (LLM)

zod-typed methods, each with `offTopic: boolean` and optional `confirmAmount?: { field, value, question }` (prompt: "Si un monto parece un error de tipeo para ese concepto en Argentina, pedí confirmación antes de guardarlo"): `parseName`, `parseIncome`, `parseCategorySelection`, `parseCategoryDetail`, `parseMaxChoice`, `parseLoan`, `parseLoanPlan(files)`, `parseCardStatement(files)`, `parsePostClose(text|files)`, `parseMissingItem`, `applyCorrection`, `classifyChoice` (fallback when option match fails). Model: `llm.config` main alias (multimodal for files). Tests inject a fake.

## Timers (`onboarding.cron.ts`, every 15 min; claim via revision update)

1. Active, `last_prompt_at > last_inbound_at` (or no inbound), ≥15 min, `nudge_count=0`, stage ≥1 → "¿Seguimos donde quedamos? 1) Seguimos"; `onboarding_cortado`; nudge_count=1. Stage 0: skip rule 1.
2. `nudge_count ≤ 1`, ≥24 h since `last_prompt_at` and not yet retried → single retry; nudge_count=2. Then silence.
3. Completed, `path='basic'`, `cards_offer='none'`, ≥24 h since `completed_at` → "¿Cargamos tus tarjetas y préstamos? Tené a mano el resumen. 1) Ahora 2) Más tarde"; `cards_offer='sent'`.
4. Retry undelivered outbox.

Inbound after a nudge → `onboarding_retomado`, nudge_count=0. `notifications.cron.ts` schedule → `*/15 * * * *` (user request).

## Events (PostHog, distinctId = userId)

`invitacion_enviada`, `camino_elegido{path}`, `playlist_click`, `etapa_iniciada{stage}`, `etapa_confirmada{stage}`, `etapa_corregida{stage}`, `onboarding_cortado{stage}`, `onboarding_retomado{stage}`, `punto_de_partida_confirmado{duration_seconds}`, `dashboard_abierto` (web, first `/app` view with baseline), `primer_objetivo_iniciado`.

## Channel integration

- `whatsapp-channel.ts` `onDirectMessage`: after `linkedUser`, before `/reset`: `route()`; if onboarding → transcribe whole batch, map attachments, `handle(batch)`; if `'pass'` continue to agent. `onSlashCommand`: if onboarding → redirect copy.
- `whatsapp.controller.ts` link success: if routed to onboarding → `start` (Clerk first name) instead of the greeting.
- Handoff: `norteAgent` dynamic instructions get a one-paragraph baseline summary (capacity, totals, date) when a baseline exists.

## Removal (narrow)

Remove only the authenticated `/app` financial form: `apps/web/src/routes/app/-components/FinancialOnboarding*`, `useFinancialOnboarding.ts`, `financial-onboarding.types.ts`, its submit chain in `apps/web/src/features/financial/financial.server.ts`, API `src/financial-onboarding/` + tests/e2e. **Keep** `apps/web/src/routes/onboarding/*`, `apps/web/src/features/onboarding/*`, admin/informe consumers and `onboarding_drafts`.

## Lane contracts (types in `apps/api/src/onboarding/onboarding.types.ts`)

```ts
// onboarding.machine.ts (engine)
export type MachineDeps = { extractor: OnboardingExtractor; fx: { usdArs(): Promise<Money | null> }; now: Date; playlistUrl?: string };
export function newSession(userId: string, now: Date, opts: { name?: string }): SessionState;
export function start(session: SessionState, deps: MachineDeps): Promise<MachineResult>;        // Etapa 0 opening (+ invitacion_enviada)
export function step(session: SessionState, msg: InboundMessage, deps: MachineDeps): Promise<MachineResult>;
export function resumePrompt(session: SessionState): string[];                                    // replay current prompt
export function cronText(kind: 'idle' | 'retry' | 'cards_offer', session: SessionState): string;
export function openCardsFollowup(session: SessionState, deps: MachineDeps): Promise<MachineResult>;

// onboarding.repository.ts (data) — Nest provider using DATABASE_CONNECTION
getSession(userId): Promise<SessionState | null>;
createSession(s: SessionState): Promise<SessionState>;            // on conflict returns existing
saveSession(expectedRevision: number, next: SessionState, o: { outbox: { id: string; text: string }[]; processedIds: string[] }): Promise<boolean>; // false = conflict; bumps revision
isProcessed(userId, messageId): Promise<boolean>;
pendingOutbox(userId): Promise<{ id: string; text: string }[]>;
markDelivered(userId, ids: string[], at: Date): Promise<void>;    // sets last_prompt_at
publishBaseline(p: BaselinePublish, messageId?: string): Promise<'published' | 'already' | 'conflict'>; // also completes session, records messageId as processed, enqueues finalReply
publishCards(s: SessionState, finalReply: string, messageId?: string): Promise<boolean>; // false = revision conflict
findUserIdByPlaylistToken(token: string): Promise<string | null>;

// extractor.ts / fx.service.ts construction
createOnboardingExtractor(model: string): OnboardingExtractor; // model id from llm.config main alias
new FxService(fetchImpl?: typeof fetch); usdArs(): Promise<Money | null>;
// Nudge resume: machine treats "1"/"seguimos" while session.nudgeCount > 0 as resume (resumePrompt). Service sets nudgeCount=0 and lastInboundAt=now on the saved session after every step.
hasBaseline(userId): Promise<boolean>;
baselineSummary(userId): Promise<{ confirmedAt: Date; totals: CapacityTotals } | null>;
cronCandidates(now: Date): Promise<SessionState[]>;               // active sessions + basic completed w/o cards offer + undelivered outbox
```

## Known issues (accepted)

- Published recurring plan rows appear in `getMovementsInRange` (createdAt-based), same as the old web form.
- Downstream readers use fixed `PLANNING_ARS_PER_USD`; baseline uses MEP.
