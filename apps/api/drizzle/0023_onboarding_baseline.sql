CREATE TABLE "budget_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"standard_key" text,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"level" text NOT NULL,
	"custom" boolean NOT NULL,
	"visible" boolean NOT NULL,
	"pending_amount" boolean NOT NULL,
	CONSTRAINT "budget_categories_user_normalized_name_key" UNIQUE("user_id","normalized_name"),
	CONSTRAINT "budget_categories_level_check" CHECK ("budget_categories"."level" in ('essential', 'reducible', 'treat'))
);
--> statement-breakpoint
CREATE TABLE "card_commitments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"installment_number" integer,
	"installment_total" integer,
	"amount" numeric(12, 2) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"due_month" date NOT NULL,
	"statement_month" date,
	"paid" boolean NOT NULL,
	CONSTRAINT "card_commitments_kind_check" CHECK ("card_commitments"."kind" in ('statement_balance', 'installment', 'post_close')),
	CONSTRAINT "card_commitments_currency_check" CHECK ("card_commitments"."currency" in ('ARS', 'USD'))
);
--> statement-breakpoint
CREATE TABLE "card_declared_matches" (
	"commitment_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "card_declared_matches_commitment_id_expense_id_pk" PRIMARY KEY("commitment_id","expense_id"),
	CONSTRAINT "card_declared_matches_status_check" CHECK ("card_declared_matches"."status" in ('matched', 'user_confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "credit_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"brand" text NOT NULL,
	"bank" text NOT NULL,
	"closing_day" integer,
	"due_day" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_cards_brand_check" CHECK ("credit_cards"."brand" in ('visa', 'master', 'amex', 'other'))
);
--> statement-breakpoint
CREATE TABLE "declared_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"category_id" uuid NOT NULL,
	"estimated_amount" numeric(12, 2) NOT NULL,
	"max_amount" numeric(12, 2) NOT NULL,
	"difference" numeric(12, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"expense_id" uuid,
	"monthly_payment" numeric(12, 2) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"remaining_installments" integer,
	"as_of_month" date NOT NULL,
	"adjusts" text NOT NULL,
	"paid_month" date,
	"payment_plan_attached" boolean NOT NULL,
	CONSTRAINT "loans_currency_check" CHECK ("loans"."currency" in ('ARS', 'USD')),
	CONSTRAINT "loans_adjusts_check" CHECK ("loans"."adjusts" in ('fixed', 'adjusts', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "onboarding_baselines" (
	"user_id" text NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"income_total" numeric(12, 2) NOT NULL,
	"essential_total" numeric(12, 2) NOT NULL,
	"reducible_max_total" numeric(12, 2) NOT NULL,
	"treat_max_total" numeric(12, 2) NOT NULL,
	"savings_capacity" numeric(12, 2) NOT NULL,
	"fx_usd_ars" numeric(12, 2),
	"snapshot" jsonb NOT NULL,
	"duration_seconds" integer NOT NULL,
	CONSTRAINT "onboarding_baselines_user_id_key" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "onboarding_sessions" (
	"user_id" text PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"path" text,
	"stage" integer NOT NULL,
	"step" varchar NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"draft" jsonb NOT NULL,
	"outbox" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"processed_message_ids" text[] DEFAULT '{}' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"last_inbound_at" timestamp with time zone,
	"last_prompt_at" timestamp with time zone,
	"nudge_count" integer NOT NULL,
	"cards_offer" text NOT NULL,
	"cards_offer_sent_at" timestamp with time zone,
	"playlist_token" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_sessions_path_check" CHECK ("onboarding_sessions"."path" in ('basic', 'full')),
	CONSTRAINT "onboarding_sessions_mode_check" CHECK ("onboarding_sessions"."mode" in ('initial', 'cards_followup')),
	CONSTRAINT "onboarding_sessions_status_check" CHECK ("onboarding_sessions"."status" in ('active', 'completed')),
	CONSTRAINT "onboarding_sessions_cards_offer_check" CHECK ("onboarding_sessions"."cards_offer" in ('none', 'sent', 'accepted', 'declined'))
);
--> statement-breakpoint
ALTER TABLE "expenses" DROP CONSTRAINT "expenses_end_month_check";--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "level" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "estimated_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "occurrence_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "frequency" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "payment_method" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "card_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "is_fixed" boolean;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "due_day" integer;--> statement-breakpoint
ALTER TABLE "incomes" ADD COLUMN "end_month" date;--> statement-breakpoint
ALTER TABLE "incomes" ADD COLUMN "pay_day" integer;--> statement-breakpoint
ALTER TABLE "incomes" ADD COLUMN "is_fixed" boolean;--> statement-breakpoint
ALTER TABLE "incomes" ADD COLUMN "frequency" text;--> statement-breakpoint
ALTER TABLE "incomes" ADD COLUMN "received_month" date;--> statement-breakpoint
ALTER TABLE "card_commitments" ADD CONSTRAINT "card_commitments_card_id_credit_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."credit_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_declared_matches" ADD CONSTRAINT "card_declared_matches_commitment_id_card_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."card_commitments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_declared_matches" ADD CONSTRAINT "card_declared_matches_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "declared_intents" ADD CONSTRAINT "declared_intents_category_id_budget_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."budget_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_budget_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."budget_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_card_id_credit_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."credit_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_level_check" CHECK ("expenses"."level" in ('essential', 'reducible', 'treat'));--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_frequency_check" CHECK ("expenses"."frequency" in ('monthly', 'bimonthly', 'quarterly', 'annual'));--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_payment_method_check" CHECK ("expenses"."payment_method" in ('cash', 'transfer', 'debit', 'card'));--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_end_month_check" CHECK ("expenses"."end_month" is null or ("expenses"."recurring" and "expenses"."end_month" >= "expenses"."effective_month"));--> statement-breakpoint
ALTER TABLE "incomes" ADD CONSTRAINT "incomes_frequency_check" CHECK ("incomes"."frequency" in ('monthly', 'semiannual', 'once'));--> statement-breakpoint
ALTER TABLE "incomes" ADD CONSTRAINT "incomes_end_month_check" CHECK ("incomes"."end_month" is null or ("incomes"."recurring" and "incomes"."end_month" >= "incomes"."effective_month"));