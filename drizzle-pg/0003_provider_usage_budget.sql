CREATE TABLE IF NOT EXISTS "provider_budget" (
  "id" integer PRIMARY KEY NOT NULL CHECK ("id" = 1),
  "budget_usd" numeric(12,6) NOT NULL DEFAULT 0 CHECK ("budget_usd" >= 0),
  "spent_usd" numeric(12,6) NOT NULL DEFAULT 0 CHECK ("spent_usd" >= 0),
  "reserved_usd" numeric(12,6) NOT NULL DEFAULT 0 CHECK ("reserved_usd" >= 0),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_usage" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "provider" varchar(32) NOT NULL,
  "model" varchar(191) NOT NULL,
  "reserved_usd" numeric(12,6) NOT NULL,
  "actual_usd" numeric(12,6) NOT NULL DEFAULT 0,
  "total_tokens" integer NOT NULL DEFAULT 0,
  "status" varchar(24) NOT NULL DEFAULT 'reserved',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_usage_created_at_idx" ON "provider_usage" ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_usage_user_id_idx" ON "provider_usage" ("user_id", "created_at" DESC);
