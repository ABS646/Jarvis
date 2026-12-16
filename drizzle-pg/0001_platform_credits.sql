CREATE TABLE "credit_wallets" (
  "id" serial PRIMARY KEY NOT NULL,
  "userId" integer NOT NULL,
  "balance" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp DEFAULT now() NOT NULL,
  "updatedAt" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "credit_wallets_user_unique" UNIQUE("userId")
);
--> statement-breakpoint
CREATE TABLE "credit_transactions" (
  "id" serial PRIMARY KEY NOT NULL,
  "userId" integer NOT NULL,
  "amount" integer NOT NULL,
  "balanceAfter" integer NOT NULL,
  "kind" varchar(24) NOT NULL,
  "description" text NOT NULL,
  "idempotencyKey" varchar(191) NOT NULL,
  "createdAt" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "credit_transactions_idempotencyKey_unique" UNIQUE("idempotencyKey")
);
