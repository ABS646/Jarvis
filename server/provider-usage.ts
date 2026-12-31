import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { calculateCreditSettlement } from "./billing-policy";
import { ENV } from "./_core/env";

export const MAX_PROVIDER_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_PROVIDER_OUTPUT_TOKENS = 2048;
export const MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION = 2;
export const MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION = 5;
export const MAX_PROVIDER_IMAGE_PRICE_USD = 0.01;

export type SpendReservation = { id: number; reservedUsd: number };

export function estimateMaximumRequestCost(inputBytes: number, outputTokens: number, imageCount = 0) {
  if (!Number.isSafeInteger(inputBytes) || inputBytes < 1 || inputBytes > MAX_PROVIDER_INPUT_BYTES) {
    throw new Error("This request is too large for the current safe AI spending limit. Shorten the message or split the task.");
  }
  if (!Number.isSafeInteger(imageCount) || imageCount < 0 || imageCount > 270) {
    throw new Error("This request contains too many images for the current safe AI spending limit.");
  }
  const boundedOutput = Math.min(Math.max(1, Math.floor(outputTokens)), MAX_PROVIDER_OUTPUT_TOKENS);
  // A UTF-8 byte upper bound is deliberately used for prompt tokens and base64 image payloads.
  // File and video URL inputs are blocked before reservation until their provider cost can be bounded.
  const maximum = (
    inputBytes * MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION +
    boundedOutput * MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION
  ) / 1_000_000 + imageCount * MAX_PROVIDER_IMAGE_PRICE_USD;
  return Math.ceil(Math.max(maximum, 0.000001) * 1_000_000) / 1_000_000;
}

export async function reserveProviderSpend(input: {
  userId: number | null;
  model: string;
  inputBytes: number;
  outputTokens: number;
  imageCount?: number;
  reservedCredits?: number;
  billingFxRate?: number | null;
}): Promise<SpendReservation> {
  const db = await getDb();
  if (!db) throw new Error("Provider spending is blocked because the billing database is unavailable.");
  const budget = ENV.jarvisProviderBudgetUsd;
  if (budget <= 0) throw new Error("Paid AI requests are paused. The owner must configure the J.A.R.V.I.S provider budget first.");
  const reservedUsd = estimateMaximumRequestCost(input.inputBytes, input.outputTokens, input.imageCount ?? 0);

  await db.execute(sql`INSERT INTO provider_budget (id, budget_usd, spent_usd, reserved_usd)
    VALUES (1, ${budget}, 0, 0) ON CONFLICT (id) DO NOTHING`);
  await db.execute(sql`UPDATE provider_budget SET budget_usd = LEAST(budget_usd, ${budget}), updated_at = NOW() WHERE id = 1`);
  const reserved = await db.execute(sql`UPDATE provider_budget
    SET reserved_usd = reserved_usd + ${reservedUsd}, updated_at = NOW()
    WHERE id = 1 AND spent_usd + reserved_usd + ${reservedUsd} <= budget_usd
    RETURNING id`);
  const rows = (reserved as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
  if (!rows.length) throw new Error("J.A.R.V.I.S provider budget reached. No paid request was sent.");

  try {
    const reservedCredits = input.reservedCredits ?? 0;
    if (!Number.isSafeInteger(reservedCredits) || reservedCredits < 0) throw new Error("Invalid customer credit reservation.");
    const inserted = await db.execute(sql`INSERT INTO provider_usage
      (user_id, provider, model, reserved_usd, reserved_credits, billing_fx_rate, billing_status, status)
      VALUES (${input.userId}, 'openrouter', ${input.model}, ${reservedUsd}, ${reservedCredits},
        ${input.billingFxRate ?? null}, ${reservedCredits > 0 ? "pending" : "not_applicable"}, 'reserved')
      RETURNING id`);
    const usageRows = (inserted as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
    if (!usageRows[0]) throw new Error("Could not create provider usage ledger entry.");
    return { id: Number(usageRows[0].id), reservedUsd };
  } catch (error) {
    await db.execute(sql`UPDATE provider_budget
      SET reserved_usd = GREATEST(0, reserved_usd - ${reservedUsd}), updated_at = NOW()
      WHERE id = 1`);
    throw error;
  }
}


export async function reserveProviderSpendAmount(input: {
  userId: number | null;
  model: string;
  amountUsd: number;
  provider?: string;
}): Promise<SpendReservation> {
  const db = await getDb();
  if (!db) throw new Error("Provider spending is blocked because the billing database is unavailable.");
  if (!Number.isFinite(input.amountUsd) || input.amountUsd <= 0 || input.amountUsd > 100) {
    throw new Error("The video price could not be safely estimated. No paid job was submitted.");
  }
  const budget = ENV.jarvisProviderBudgetUsd;
  if (budget <= 0) throw new Error("Paid generation is paused. The owner must configure the shared J.A.R.V.I.S budget first.");
  const reservedUsd = Math.ceil(input.amountUsd * 1_000_000) / 1_000_000;

  await db.execute(sql`INSERT INTO provider_budget (id, budget_usd, spent_usd, reserved_usd)
    VALUES (1, ${budget}, 0, 0) ON CONFLICT (id) DO NOTHING`);
  await db.execute(sql`UPDATE provider_budget SET budget_usd = LEAST(budget_usd, ${budget}), updated_at = NOW() WHERE id = 1`);
  const reserved = await db.execute(sql`UPDATE provider_budget
    SET reserved_usd = reserved_usd + ${reservedUsd}, updated_at = NOW()
    WHERE id = 1 AND spent_usd + reserved_usd + ${reservedUsd} <= budget_usd
    RETURNING id`);
  const rows = (reserved as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
  if (!rows.length) throw new Error("J.A.R.V.I.S shared provider budget reached. No paid video job was submitted.");

  try {
    const inserted = await db.execute(sql`INSERT INTO provider_usage
      (user_id, provider, model, reserved_usd, reserved_credits, billing_status, status)
      VALUES (${input.userId}, ${input.provider ?? "openrouter-video"}, ${input.model}, ${reservedUsd}, 0, 'not_applicable', 'reserved')
      RETURNING id`);
    const usageRows = (inserted as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
    if (!usageRows[0]) throw new Error("Could not create video usage ledger entry.");
    return { id: Number(usageRows[0].id), reservedUsd };
  } catch (error) {
    await db.execute(sql`UPDATE provider_budget
      SET reserved_usd = GREATEST(0, reserved_usd - ${reservedUsd}), updated_at = NOW()
      WHERE id = 1`);
    throw error;
  }
}

export async function settleProviderSpend(id: number, actualUsd: number, status: "succeeded" | "failed", totalTokens = 0) {
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable while settling provider usage.");
  const safeCost = Number.isFinite(actualUsd) ? Math.max(0, actualUsd) : 0;
  await db.transaction(async tx => {
    const result = await tx.execute(sql`UPDATE provider_usage
      SET actual_usd = ${safeCost}, total_tokens = ${Math.max(0, totalTokens)}, status = ${status}, settled_at = NOW()
      WHERE id = ${id} AND status = 'reserved'
      RETURNING reserved_usd`);
    const rows = (result as unknown as { rows?: Array<{ reserved_usd: string | number }> }).rows ?? [];
    if (!rows[0]) return;
    await tx.execute(sql`UPDATE provider_budget
      SET reserved_usd = GREATEST(0, reserved_usd - ${Number(rows[0].reserved_usd)}),
          spent_usd = spent_usd + ${safeCost}, updated_at = NOW()
      WHERE id = 1`);
  });
}


/**
 * Atomically debit the customer's maximum-cost reservation and attach it to the
 * provider usage row. The provider call must not start until this transaction succeeds.
 */
export async function reserveCustomerCreditsForUsage(id: number, userId: number, credits: number) {
  if (!Number.isSafeInteger(credits) || credits <= 0) throw new Error("Customer credit reservation must be a positive whole number.");
  const db = await getDb();
  if (!db) throw new Error("Customer credit reservation is blocked because the database is unavailable.");
  await db.transaction(async tx => {
    const locked = await tx.execute(sql`SELECT user_id, reserved_credits, billing_status
      FROM provider_usage WHERE id = ${id} FOR UPDATE`);
    const row = (locked as unknown as { rows?: Array<{ user_id: number; reserved_credits: number; billing_status: string }> }).rows?.[0];
    if (!row || Number(row.user_id) !== userId) throw new Error("Provider usage reservation could not be verified.");
    if (row.billing_status === "reserved") return;
    if (row.billing_status !== "pending" || Number(row.reserved_credits) !== credits) {
      throw new Error("Provider usage credit reservation is not in a reservable state.");
    }
    await tx.execute(sql`INSERT INTO credit_wallets ("userId", balance) VALUES (${userId}, 0)
      ON CONFLICT ("userId") DO NOTHING`);
    const updated = await tx.execute(sql`UPDATE credit_wallets
      SET balance = balance - ${credits}, "updatedAt" = NOW()
      WHERE "userId" = ${userId} AND balance >= ${credits}
      RETURNING balance`);
    const updatedRows = (updated as unknown as { rows?: Array<{ balance: number }> }).rows ?? [];
    if (!updatedRows[0]) throw new Error("Insufficient credits. Add credits before using paid AI.");
    await tx.execute(sql`INSERT INTO credit_transactions
      ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
      VALUES (${userId}, ${-credits}, ${updatedRows[0].balance}, 'usage',
        'Reserved maximum AI provider cost', ${"provider-usage:" + id + ":reserve"})
      ON CONFLICT ("idempotencyKey") DO NOTHING`);
    await tx.execute(sql`UPDATE provider_usage SET billing_status = 'reserved' WHERE id = ${id} AND billing_status = 'pending'`);
  });
}

/** Mark an uncharged provider reservation as rejected after the wallet check fails. */
export async function rejectCustomerCreditsForUsage(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable while releasing customer reservation.");
  await db.execute(sql`UPDATE provider_usage SET billing_status = 'rejected'
    WHERE id = ${id} AND billing_status = 'pending'`);
}

/**
 * Settle/refund the customer wallet once, using the FX rate stored at reservation
 * time. Additional charges are conditional; an insufficient balance is flagged
 * for owner reconciliation rather than allowing a negative wallet.
 */
export async function settleCustomerCreditsForUsage(id: number, actualProviderCostUsd: number) {
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable while settling customer credits.");
  const safeCost = Number.isFinite(actualProviderCostUsd) ? Math.max(0, actualProviderCostUsd) : 0;
  return db.transaction(async tx => {
    const locked = await tx.execute(sql`SELECT user_id, reserved_credits, billing_fx_rate, billing_status
      FROM provider_usage WHERE id = ${id} FOR UPDATE`);
    const row = (locked as unknown as { rows?: Array<{
      user_id: number | null; reserved_credits: number; billing_fx_rate: string | number | null; billing_status: string;
    }> }).rows?.[0];
    if (!row || row.billing_status !== "reserved") return { status: row?.billing_status ?? "missing" };
    const userId = Number(row.user_id);
    const reservedCredits = Number(row.reserved_credits);
    const fxRate = Number(row.billing_fx_rate);
    if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(reservedCredits) ||
        reservedCredits <= 0 || !Number.isFinite(fxRate) || fxRate < 500 || fxRate > 5000) {
      await tx.execute(sql`UPDATE provider_usage SET billing_status = 'review_required' WHERE id = ${id}`);
      return { status: "review_required" as const };
    }

    let settlement: ReturnType<typeof calculateCreditSettlement>;
    try {
      settlement = calculateCreditSettlement(reservedCredits, safeCost, fxRate);
    } catch {
      await tx.execute(sql`UPDATE provider_usage SET billing_status = 'review_required' WHERE id = ${id}`);
      return { status: "review_required" as const };
    }

    let billingStatus: "settled" | "review_required" = "settled";
    if (settlement.refundCredits > 0) {
      const updated = await tx.execute(sql`UPDATE credit_wallets
        SET balance = balance + ${settlement.refundCredits}, "updatedAt" = NOW()
        WHERE "userId" = ${userId} RETURNING balance`);
      const rows = (updated as unknown as { rows?: Array<{ balance: number }> }).rows ?? [];
      if (!rows[0]) throw new Error("Customer wallet missing during provider credit refund.");
      await tx.execute(sql`INSERT INTO credit_transactions
        ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
        VALUES (${userId}, ${settlement.refundCredits}, ${rows[0].balance}, 'refund',
          'Refunded unused AI provider reservation', ${"provider-usage:" + id + ":refund"})
        ON CONFLICT ("idempotencyKey") DO NOTHING`);
    } else if (settlement.additionalCredits > 0) {
      const updated = await tx.execute(sql`UPDATE credit_wallets
        SET balance = balance - ${settlement.additionalCredits}, "updatedAt" = NOW()
        WHERE "userId" = ${userId} AND balance >= ${settlement.additionalCredits}
        RETURNING balance`);
      const rows = (updated as unknown as { rows?: Array<{ balance: number }> }).rows ?? [];
      if (!rows[0]) {
        billingStatus = "review_required";
      } else {
        await tx.execute(sql`INSERT INTO credit_transactions
          ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
          VALUES (${userId}, ${-settlement.additionalCredits}, ${rows[0].balance}, 'usage',
            'Settled additional AI provider cost', ${"provider-usage:" + id + ":overage"})
          ON CONFLICT ("idempotencyKey") DO NOTHING`);
      }
    }
    await tx.execute(sql`UPDATE provider_usage
      SET actual_credits = ${settlement.actualCredits}, billing_status = ${billingStatus}
      WHERE id = ${id} AND billing_status = 'reserved'`);
    return { status: billingStatus, actualCredits: settlement.actualCredits, refundCredits: settlement.refundCredits, additionalCredits: settlement.additionalCredits };
  });
}


/** Retry customer settlement after a provider ledger was settled but wallet settlement hit a transient error. */
export async function reconcileSettledCustomerCredits(limit = 50) {
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable during customer-credit reconciliation.");
  const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const result = await db.execute(sql`SELECT id, actual_usd
    FROM provider_usage
    WHERE billing_status = 'reserved' AND status IN ('succeeded', 'failed')
    ORDER BY settled_at ASC NULLS FIRST, id ASC
    LIMIT ${boundedLimit}`);
  const rows = (result as unknown as { rows?: Array<{ id: number; actual_usd: string | number | null }> }).rows ?? [];
  let settled = 0;
  let reviewRequired = 0;
  for (const row of rows) {
    const outcome = await settleCustomerCreditsForUsage(Number(row.id), Number(row.actual_usd ?? 0));
    if (outcome.status === "settled") settled++;
    else if (outcome.status === "review_required") reviewRequired++;
  }
  return { checked: rows.length, settled, reviewRequired };
}
