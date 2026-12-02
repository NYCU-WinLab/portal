CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'in_review' NOT NULL,
	"deposit_account" text,
	"payer" text,
	"handler" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claims_status" CHECK ("claims"."status" in ('in_review', 'approved')),
	CONSTRAINT "claims_deposit_account" CHECK ("claims"."deposit_account" in ('post', 'esun'))
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item" text NOT NULL,
	"spent_on" date NOT NULL,
	"currency" text DEFAULT 'TWD' NOT NULL,
	"amount_cents" integer,
	"amount_twd" integer,
	"project" text,
	"payer" text,
	"invoice_no" text,
	"claim_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_currency" CHECK ("expenses"."currency" in ('TWD', 'USD')),
	CONSTRAINT "expenses_amount" CHECK ("expenses"."amount_cents" >= 0),
	CONSTRAINT "expenses_amount_twd" CHECK ("expenses"."amount_twd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "receipt_expenses" (
	"receipt_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	CONSTRAINT "receipt_expenses_receipt_id_expense_id_pk" PRIMARY KEY("receipt_id","expense_id")
);
--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "kind" text DEFAULT 'receipt' NOT NULL;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "claim_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_expenses" ADD CONSTRAINT "receipt_expenses_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_expenses" ADD CONSTRAINT "receipt_expenses_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_spent_on_index" ON "expenses" USING btree ("spent_on");--> statement-breakpoint
CREATE INDEX "expenses_claim_id_index" ON "expenses" USING btree ("claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_invoice_no" ON "expenses" USING btree ("invoice_no");--> statement-breakpoint
CREATE INDEX "receipt_expenses_expense_id_index" ON "receipt_expenses" USING btree ("expense_id");--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_kind" CHECK ("receipts"."kind" in ('receipt', 'card_statement', 'merged_invoice'));--> statement-breakpoint
-- Backfill: every receipt from before claims becomes one expense in NT$
-- (amount left empty: the old rows kept it only in the name), proven by
-- that receipt. Receipts with the same status, project, uploader and
-- account become one claim.
CREATE TEMP TABLE "receipt_claim_groups" ON COMMIT DROP AS
SELECT gen_random_uuid() AS "claim_id", "status", "project", "uploader_id", "deposit_account", "first_at"
FROM (
	SELECT "status", "project", "uploader_id", "deposit_account", min("created_at") AS "first_at"
	FROM "receipts"
	GROUP BY "status", "project", "uploader_id", "deposit_account"
) AS "groups";--> statement-breakpoint
INSERT INTO "claims" ("id", "status", "deposit_account", "payer", "created_at", "updated_at")
SELECT g."claim_id",
	CASE g."status" WHEN 'approved' THEN 'approved' ELSE 'in_review' END,
	g."deposit_account", u."name", g."first_at", now()
FROM "receipt_claim_groups" g
LEFT JOIN "users" u ON u."id" = g."uploader_id";--> statement-breakpoint
CREATE TEMP TABLE "receipt_expense_map" ON COMMIT DROP AS
SELECT "id" AS "receipt_id", gen_random_uuid() AS "expense_id" FROM "receipts";--> statement-breakpoint
INSERT INTO "expenses" ("id", "item", "spent_on", "currency", "project", "payer", "claim_id", "created_by", "created_at", "updated_at")
SELECT m."expense_id", r."name", (r."created_at" AT TIME ZONE 'Asia/Taipei')::date, 'TWD',
	r."project", u."name", g."claim_id", r."uploader_id", r."created_at", now()
FROM "receipts" r
JOIN "receipt_expense_map" m ON m."receipt_id" = r."id"
JOIN "receipt_claim_groups" g
	ON g."status" = r."status"
	AND g."project" IS NOT DISTINCT FROM r."project"
	AND g."uploader_id" IS NOT DISTINCT FROM r."uploader_id"
	AND g."deposit_account" IS NOT DISTINCT FROM r."deposit_account"
LEFT JOIN "users" u ON u."id" = r."uploader_id";--> statement-breakpoint
INSERT INTO "receipt_expenses" ("receipt_id", "expense_id")
SELECT "receipt_id", "expense_id" FROM "receipt_expense_map";
