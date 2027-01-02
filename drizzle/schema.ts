import { sql } from "drizzle-orm";
import {
  check,
  date,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * Core user table backing the Supabase-authenticated application.
 * The Supabase user ID is stored in openId and remains the per-user identity key.
 */
export const userRole = pgEnum("user_role", ["user", "admin"]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: userRole("role").default("user").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: false })
    .defaultNow()
    .notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const serviceConnections = pgTable("service_connections", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  provider: varchar("provider", { length: 32 }).notNull(),
  status: varchar("status", { length: 24 }).notNull().default("ready"),
  accountId: varchar("accountId", { length: 191 }),
  accountLabel: text("accountLabel"),
  scopes: text("scopes"),
  encryptedAccessToken: text("encryptedAccessToken"),
  encryptedRefreshToken: text("encryptedRefreshToken"),
  expiresAt: timestamp("expiresAt", { withTimezone: false }),
  metadata: text("metadata"),
  createdAt: timestamp("createdAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  lastUsedAt: timestamp("lastUsedAt", { withTimezone: false }),
});

export type ServiceConnection = typeof serviceConnections.$inferSelect;
export type InsertServiceConnection = typeof serviceConnections.$inferInsert;

export const backgroundJobs = pgTable("background_jobs", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  kind: varchar("kind", { length: 64 }).notNull(),
  status: varchar("status", { length: 24 }).notNull().default("queued"),
  payload: text("payload").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 191 }).notNull().unique(),
  runAfter: timestamp("runAfter", { withTimezone: false })
    .defaultNow()
    .notNull(),
  attempts: integer("attempts").notNull().default(0),
  lockedAt: timestamp("lockedAt", { withTimezone: false }),
  lastError: text("lastError"),
  resultPayload: text("resultPayload"),
  createdAt: timestamp("createdAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
});

export type BackgroundJob = typeof backgroundJobs.$inferSelect;
export type InsertBackgroundJob = typeof backgroundJobs.$inferInsert;

export const activityEvents = pgTable("activity_events", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  kind: varchar("kind", { length: 24 }).notNull(),
  message: text("message").notNull(),
  metadata: text("metadata"),
  createdAt: timestamp("createdAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
});

export type ActivityEvent = typeof activityEvents.$inferSelect;
export type InsertActivityEvent = typeof activityEvents.$inferInsert;

export const workflowTasks = pgTable("workflow_tasks", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  title: varchar("title", { length: 191 }).notNull(),
  detail: text("detail").notNull(),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  progress: integer("progress").notNull().default(0),
  approvalRequired: integer("approvalRequired").notNull().default(1),
  error: text("error"),
  createdAt: timestamp("createdAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
});

export type WorkflowTask = typeof workflowTasks.$inferSelect;
export type InsertWorkflowTask = typeof workflowTasks.$inferInsert;

export const approvalRequests = pgTable("approval_requests", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  action: varchar("action", { length: 191 }).notNull(),
  detail: text("detail").notNull(),
  tag: varchar("tag", { length: 32 }).notNull(),
  risk: varchar("risk", { length: 24 }).notNull().default("review"),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  executionStatus: varchar("executionStatus", { length: 24 })
    .notNull()
    .default("not_started"),
  idempotencyKey: varchar("idempotencyKey", { length: 191 }).notNull().unique(),
  executionError: text("executionError"),
  createdAt: timestamp("createdAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
  decidedAt: timestamp("decidedAt", { withTimezone: false }),
  updatedAt: timestamp("updatedAt", { withTimezone: false })
    .defaultNow()
    .notNull(),
});

export type ApprovalRequest = typeof approvalRequests.$inferSelect;
export type InsertApprovalRequest = typeof approvalRequests.$inferInsert;

export const environmentSecrets = pgTable(
  "environment_secrets",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId").notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    encryptedValue: text("encryptedValue").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: false })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: false })
      .defaultNow()
      .notNull(),
  },
  table => ({
    userNameUnique: uniqueIndex("environment_secrets_user_name_unique").on(
      table.userId,
      table.name
    ),
  })
);

export type EnvironmentSecret = typeof environmentSecrets.$inferSelect;
export type InsertEnvironmentSecret = typeof environmentSecrets.$inferInsert;


// Customer credit wallets. Platform owners bypass this ledger entirely.
export const creditWallets = pgTable(
  "credit_wallets",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId").notNull(),
    balance: integer("balance").notNull().default(0),
    dailyBalance: integer("daily_balance").notNull().default(0),
    dailyExpiresAt: timestamp("daily_expires_at", { withTimezone: true }),
    purchasedBalance: integer("purchased_balance").notNull().default(0),
    createdAt: timestamp("createdAt", { withTimezone: false }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: false }).defaultNow().notNull(),
  },
  table => ({
    userUnique: uniqueIndex("credit_wallets_user_unique").on(table.userId),
    balanceNonnegative: check("credit_wallets_balance_nonnegative", sql`${table.balance} >= 0`),
    dailyBalanceNonnegative: check("credit_wallets_daily_balance_nonnegative", sql`${table.dailyBalance} >= 0`),
    purchasedBalanceNonnegative: check("credit_wallets_purchased_balance_nonnegative", sql`${table.purchasedBalance} >= 0`),
    balanceMatchesBuckets: check("credit_wallets_balance_matches_buckets", sql`${table.balance} = ${table.dailyBalance} + ${table.purchasedBalance}`),
  })
);

export type CreditWallet = typeof creditWallets.$inferSelect;

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId").notNull(),
    amount: integer("amount").notNull(),
    balanceAfter: integer("balanceAfter").notNull(),
    kind: varchar("kind", { length: 24 }).notNull(),
    description: text("description").notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 191 }).notNull().unique(),
    createdAt: timestamp("createdAt", { withTimezone: false }).defaultNow().notNull(),
  }
);

export type CreditTransaction = typeof creditTransactions.$inferSelect;

// Paystack NGN billing ledger. Monetary values are stored in kobo.
export const billingPayments = pgTable("billing_payments", {
  reference: varchar("reference", { length: 128 }).primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productKey: varchar("product_key", { length: 24 }).notNull(),
  amountKobo: integer("amount_kobo").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("NGN"),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  authorizationUrl: text("authorization_url"),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const billingSubscriptions = pgTable("billing_subscriptions", {
  userId: integer("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  planKey: varchar("plan_key", { length: 12 }).notNull(),
  planCode: varchar("plan_code", { length: 64 }).notNull(),
  customerCode: varchar("customer_code", { length: 64 }),
  subscriptionCode: varchar("subscription_code", { length: 64 }).unique(),
  status: varchar("status", { length: 24 }).notNull().default("active"),
  lastDailyGrantDate: date("last_daily_grant_date"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const billingWebhookEvents = pgTable("billing_webhook_events", {
  eventKey: varchar("event_key", { length: 191 }).primaryKey(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});

export const billingSubscriptionHistory = pgTable("billing_subscription_history", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  subscriptionCode: varchar("subscription_code", { length: 64 }),
  planKey: varchar("plan_key", { length: 12 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  status: varchar("status", { length: 24 }).notNull(),
  amountSubunits: integer("amount_subunits"),
  currency: varchar("currency", { length: 3 }),
  eventKey: varchar("event_key", { length: 191 }).notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const billingDailyGrants = pgTable("billing_daily_grants", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantDate: date("grant_date").notNull(),
  credits: integer("credits").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  userDateUnique: uniqueIndex("billing_daily_grants_user_date_unique").on(table.userId, table.grantDate),
}));


// User-owned knowledge base for retrieval-augmented assistant responses.
export const knowledgeDocuments = pgTable("knowledge_documents", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  title: varchar("title", { length: 191 }).notNull(),
  sourceType: varchar("source_type", { length: 24 }).notNull().default("text"),
  createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: false }).defaultNow().notNull(),
});

export const knowledgeChunks = pgTable("knowledge_chunks", {
  id: serial("id").primaryKey(),
  documentId: integer("document_id").notNull(),
  userId: integer("user_id").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
});

export type KnowledgeDocument = typeof knowledgeDocuments.$inferSelect;


/** Account-wide chat history. lastAccessedAt is refreshed whenever a chat is opened or used. */
export const chatSessions = pgTable(
  "chat_sessions",
  {
    id: varchar("id", { length: 96 }).notNull(),
    userId: integer("user_id").notNull(),
    title: varchar("title", { length: 191 }).notNull(),
    messages: text("messages").notNull(),
    archived: integer("archived").notNull().default(0),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  table => ({ userChatUnique: uniqueIndex("chat_sessions_user_chat_unique").on(table.userId, table.id) })
);
