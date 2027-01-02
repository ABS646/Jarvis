import { sql } from "drizzle-orm";
import { expireDailyCreditBuckets, getDb } from "./db";
import { calculateCreditDebit, calculateCreditRefund } from "./credit-buckets";
import { calculateCreditSettlement, getUsdNgnRate, quoteProviderCostCredits } from "./billing-policy";
import { ENV } from "./_core/env";

export const MAX_PROVIDER_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_PROVIDER_OUTPUT_TOKENS = 2048;
export const MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION = 2;
export const MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION = 5;
export const MAX_PROVIDER_IMAGE_PRICE_USD = 0.01;

export type SpendReservation = { id: number; reservedUsd: number };

/**
 * Read live provider funds before reserving spend. Prefer account balance; if the
 * configured key cannot read account credits, use a finite per-key remaining cap.
 * Fail closed when neither source can establish an available balance.
 */
export async function getOpenRouterAvailableUsd(): Promise<number> {
  const apiKey = ENV.openRouterApiKey.trim();
  if (!apiKey) throw new Error("OpenRouter balance could not be verified. Paid generation is paused.");
  const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
  const read = async (path: string) => {
    const response = await fetch(`${ENV.openRouterBaseUrl}${path}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    return await response.json() as Record<string, any>;
  };
  try {
    const credits = await read("/credits");
    const data = credits?.data;
    if (data && Number.isFinite(data.total_credits) && Number.isFinite(data.total_usage)) {
      const grants = Number.isFinite(data.grant_credits) ? data.grant_credits : 0;
      const grantUsage = Number.isFinite(data.grant_usage) ? data.grant_usage : 0;
      return Math.max(0, data.total_credits + grants - data.total_usage - grantUsage);
    }
    const keyInfo = await read("/key");
    const remaining = keyInfo?.data?.limit_remaining;
    if (typeof remaining === "number" && Number.isFinite(remaining)) return Math.max(0, remaining);
    throw new Error("OpenRouter did not provide a readable account balance or per-key remaining limit. Use an OpenRouter management key for account balance checks, or configure a finite key limit.");
  } catch (error) {
    if (error instanceof Error && error.message.includes("did not provide")) throw error;
    throw new Error("Could not verify the live OpenRouter balance. Paid generation is paused until the balance check succeeds.");
  }
}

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
  const availableUsd = await getOpenRouterAvailableUsd();
  const reservedUsd = estimateMaximumRequestCost(input.inputBytes, input.outputTokens, input.imageCount ?? 0);

  await db.execute(sql`INSERT INTO provider_budget (id, budget_usd, spent_usd, reserved_usd)
    VALUES (1, ${availableUsd}, 0, 0) ON CONFLICT (id) DO NOTHING`);
  // The balance endpoint already accounts for provider spend. Add this app's
  // settled spend back to the ceiling so it is not subtracted twice.
  await db.execute(sql`UPDATE provider_budget
    SET budget_usd = spent_usd + ${availableUsd}, updated_at = NOW() WHERE id = 1`);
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
  reservedCredits?: number;
  billingFxRate?: number | null;
}): Promise<SpendReservation> {
  if ((input.reservedCredits ?? 0) > 0 && (!Number.isSafeInteger(input.reservedCredits) || !input.userId || input.userId <= 0 || !input.billingFxRate)) {
    throw new Error("A valid customer wallet, credit reservation, and stored FX rate are required before video submission.");
  }
  const db = await getDb();
  if (!db) throw new Error("Provider spending is blocked because the billing database is unavailable.");
  if (!Number.isFinite(input.amountUsd) || input.amountUsd <= 0 || input.amountUsd > 100) {
    throw new Error("The video price could not be safely estimated. No paid job was submitted.");
  }
  const availableUsd = await getOpenRouterAvailableUsd();
  const reservedUsd = Math.ceil(input.amountUsd * 1_000_000) / 1_000_000;

  await db.execute(sql`INSERT INTO provider_budget (id, budget_usd, spent_usd, reserved_usd)
    VALUES (1, ${availableUsd}, 0, 0) ON CONFLICT (id) DO NOTHING`);
  // Refresh the ceiling from live funds; historical database ceilings no longer
  // pin the account to an obsolete value.
  await db.execute(sql`UPDATE provider_budget
    SET budget_usd = spent_usd + ${availableUsd}, updated_at = NOW() WHERE id = 1`);
  const reserved = await db.execute(sql`UPDATE provider_budget
    SET reserved_usd = reserved_usd + ${reservedUsd}, updated_at = NOW()
    WHERE id = 1 AND spent_usd + reserved_usd + ${reservedUsd} <= budget_usd
    RETURNING id`);
  const rows = (reserved as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
  if (!rows.length) throw new Error("J.A.R.V.I.S shared provider budget reached. No paid video job was submitted.");

  try {
    const inserted = await db.execute(sql`INSERT INTO provider_usage
      (user_id, provider, model, reserved_usd, reserved_credits, billing_fx_rate, billing_status, status)
      VALUES (${input.userId}, ${input.provider ?? "openrouter-video"}, ${input.model}, ${reservedUsd}, ${input.reservedCredits ?? 0}, ${input.billingFxRate ?? null}, ${input.reservedCredits && input.reservedCredits > 0 ? "pending" : "not_applicable"}, 'reserved')
      RETURNING id`);
    const usageRows = (inserted as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
    if (!usageRows[0]) throw new Error("Could not create video usage ledger entry.");
    const id = Number(usageRows[0].id);
    if ((input.reservedCredits ?? 0) > 0) {
      try { await reserveCustomerCreditsForUsage(id, Number(input.userId), Number(input.reservedCredits)); }
      catch (error) {
        await rejectCustomerCreditsForUsage(id).catch(() => undefined);
        await db.execute(sql`UPDATE provider_usage SET actual_usd = 0, status = 'failed', settled_at = NOW() WHERE id = ${id} AND status = 'reserved'`);
        throw error;
      }
    }
    return { id, reservedUsd };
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
  await expireDailyCreditBuckets(userId);
  await db.transaction(async tx => {
    const locked = await tx.execute(sql`SELECT user_id, reserved_credits, billing_status
      FROM provider_usage WHERE id = ${id} FOR UPDATE`);
    const row = (locked as unknown as { rows?: Array<{ user_id: number; reserved_credits: number; billing_status: string }> }).rows?.[0];
    if (!row || Number(row.user_id) !== userId) throw new Error("Provider usage reservation could not be verified.");
    if (row.billing_status === "reserved") return;
    if (row.billing_status !== "pending" || Number(row.reserved_credits) !== credits) {
      throw new Error("Provider usage credit reservation is not in a reservable state.");
    }
    await tx.execute(sql`INSERT INTO credit_wallets ("userId", balance, daily_balance, purchased_balance)
      VALUES (${userId}, 0, 0, 0) ON CONFLICT ("userId") DO NOTHING`);
    const walletResult = await tx.execute(sql`SELECT daily_balance, purchased_balance, daily_expires_at
      FROM credit_wallets WHERE "userId" = ${userId} FOR UPDATE`);
    const wallet = (walletResult as unknown as { rows?: Array<{ daily_balance: number; purchased_balance: number; daily_expires_at: Date | string | null }> }).rows?.[0];
    if (!wallet) throw new Error("Customer wallet could not be locked.");
    const allocation = calculateCreditDebit({
      dailyBalance: Number(wallet.daily_balance),
      purchasedBalance: Number(wallet.purchased_balance),
      dailyExpiresAt: wallet.daily_expires_at,
      amount: credits,
    });
    await tx.execute(sql`UPDATE credit_wallets SET balance = ${allocation.balance},
      daily_balance = ${allocation.dailyBalance}, purchased_balance = ${allocation.purchasedBalance},
      daily_expires_at = CASE WHEN ${allocation.dailyBalance} > 0 THEN daily_expires_at ELSE NULL END,
      "updatedAt" = NOW() WHERE "userId" = ${userId}`);
    await tx.execute(sql`INSERT INTO credit_transactions
      ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
      VALUES (${userId}, ${-credits}, ${allocation.balance}, 'usage',
        'Reserved maximum AI provider cost', ${"provider-usage:" + id + ":reserve"})
      ON CONFLICT ("idempotencyKey") DO NOTHING`);
    await tx.execute(sql`UPDATE provider_usage SET billing_status = 'reserved',
      reserved_daily_credits = ${allocation.dailyUsed},
      reserved_purchased_credits = ${allocation.purchasedUsed},
      reserved_daily_expires_at = ${allocation.dailyUsed > 0 ? wallet.daily_expires_at : null}
      WHERE id = ${id} AND billing_status = 'pending'`);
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
  const ownerLookup = await db.execute(sql`SELECT user_id FROM provider_usage WHERE id = ${id} LIMIT 1`);
  const ownerId = Number(((ownerLookup as unknown as { rows?: Array<{ user_id: number | null }> }).rows ?? [])[0]?.user_id);
  if (Number.isSafeInteger(ownerId) && ownerId > 0) await expireDailyCreditBuckets(ownerId);
  return db.transaction(async tx => {
    const locked = await tx.execute(sql`SELECT user_id, reserved_credits, billing_fx_rate, billing_status,
        reserved_daily_credits, reserved_purchased_credits, reserved_daily_expires_at
      FROM provider_usage WHERE id = ${id} FOR UPDATE`);
    const row = (locked as unknown as { rows?: Array<{
      user_id: number | null; reserved_credits: number; billing_fx_rate: string | number | null; billing_status: string;
      reserved_daily_credits: number; reserved_purchased_credits: number; reserved_daily_expires_at: Date | string | null;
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
      const reservedDaily = Number(row.reserved_daily_credits ?? 0);
      const reservedPurchased = Number(row.reserved_purchased_credits ?? 0);
      const bucketTotal = reservedDaily + reservedPurchased;
      const refundBuckets = calculateCreditRefund({
        reservedDailyCredits: bucketTotal === reservedCredits ? reservedDaily : 0,
        reservedPurchasedCredits: bucketTotal === reservedCredits ? reservedPurchased : reservedCredits,
        actualCredits: settlement.actualCredits,
        dailyExpiresAt: row.reserved_daily_expires_at,
      });
      const walletResult = await tx.execute(sql`SELECT daily_balance, purchased_balance, daily_expires_at
        FROM credit_wallets WHERE "userId" = ${userId} FOR UPDATE`);
      const wallet = (walletResult as unknown as { rows?: Array<{ daily_balance: number; purchased_balance: number; daily_expires_at: Date | string | null }> }).rows?.[0];
      if (!wallet) throw new Error("Customer wallet missing during provider credit refund.");
      const currentExpiry = wallet.daily_expires_at ? new Date(wallet.daily_expires_at) : null;
      const originalExpiry = row.reserved_daily_expires_at ? new Date(row.reserved_daily_expires_at) : null;
      const dailyExpiry = refundBuckets.dailyRefund > 0 ? (currentExpiry && currentExpiry.getTime() > Date.now() ? currentExpiry : originalExpiry) : currentExpiry;
      const dailyBalance = Number(wallet.daily_balance) + refundBuckets.dailyRefund;
      const purchasedBalance = Number(wallet.purchased_balance) + refundBuckets.purchasedRefund;
      const newBalance = dailyBalance + purchasedBalance;
      await tx.execute(sql`UPDATE credit_wallets SET balance = ${newBalance}, daily_balance = ${dailyBalance},
        purchased_balance = ${purchasedBalance}, daily_expires_at = ${dailyBalance > 0 ? dailyExpiry : null},
        "updatedAt" = NOW() WHERE "userId" = ${userId}`);
      await tx.execute(sql`INSERT INTO credit_transactions
        ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
        VALUES (${userId}, ${settlement.refundCredits}, ${newBalance}, 'refund',
          'Refunded unused AI provider reservation to original credit buckets', ${"provider-usage:" + id + ":refund"})
        ON CONFLICT ("idempotencyKey") DO NOTHING`);
    } else if (settlement.additionalCredits > 0) {
      const walletResult = await tx.execute(sql`SELECT daily_balance, purchased_balance, daily_expires_at
        FROM credit_wallets WHERE "userId" = ${userId} FOR UPDATE`);
      const wallet = (walletResult as unknown as { rows?: Array<{ daily_balance: number; purchased_balance: number; daily_expires_at: Date | string | null }> }).rows?.[0];
      if (!wallet) throw new Error("Customer wallet missing during provider overage settlement.");
      let allocation: ReturnType<typeof calculateCreditDebit> | null = null;
      try {
        allocation = calculateCreditDebit({
          dailyBalance: Number(wallet.daily_balance),
          purchasedBalance: Number(wallet.purchased_balance),
          dailyExpiresAt: wallet.daily_expires_at,
          amount: settlement.additionalCredits,
        });
      } catch {
        billingStatus = "review_required";
      }
      if (allocation) {
        await tx.execute(sql`UPDATE credit_wallets SET balance = ${allocation.balance},
          daily_balance = ${allocation.dailyBalance}, purchased_balance = ${allocation.purchasedBalance},
          daily_expires_at = CASE WHEN ${allocation.dailyBalance} > 0 THEN daily_expires_at ELSE NULL END,
          "updatedAt" = NOW() WHERE "userId" = ${userId}`);
        await tx.execute(sql`INSERT INTO credit_transactions
          ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
          VALUES (${userId}, ${-settlement.additionalCredits}, ${allocation.balance}, 'usage',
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


/** Reserve bounded external provider usage against the shared customer wallet. */
export async function reserveExternalProviderUsage(input: {
  userId: number; provider: string; model: string; maximumCostUsd: number; ownerExempt: boolean;
}): Promise<{ id: number; reservedUsd: number; reservedCredits: number; ownerExempt: boolean }> {
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0 ||
      !/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(input.provider) || !input.model.trim() ||
      !Number.isFinite(input.maximumCostUsd) || input.maximumCostUsd <= 0 || input.maximumCostUsd > 100) {
    throw new Error("The external provider price ceiling is invalid. The paid operation is blocked.");
  }
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable. The paid operation is blocked.");
  const fxRate = input.ownerExempt ? null : getUsdNgnRate();
  const quote = input.ownerExempt ? null : quoteProviderCostCredits(input.maximumCostUsd, fxRate ?? undefined);
  const credits = quote?.estimatedCredits ?? 0;
  const inserted = await db.execute(sql`INSERT INTO provider_usage
    (user_id, provider, model, reserved_usd, reserved_credits, billing_fx_rate, billing_status, status)
    VALUES (${input.userId}, ${input.provider}, ${input.model}, ${input.maximumCostUsd},
      ${credits}, ${fxRate}, ${credits > 0 ? "pending" : "not_applicable"}, 'reserved') RETURNING id`);
  const id = Number((inserted as unknown as { rows?: Array<{ id: number }> }).rows?.[0]?.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Could not create external provider usage reservation.");
  if (credits > 0) {
    try { await reserveCustomerCreditsForUsage(id, input.userId, credits); }
    catch (error) {
      await rejectCustomerCreditsForUsage(id).catch(() => undefined);
      await db.execute(sql`UPDATE provider_usage SET actual_usd = 0, status = 'failed', settled_at = NOW() WHERE id = ${id} AND status = 'reserved'`);
      throw error;
    }
  }
  return { id, reservedUsd: input.maximumCostUsd, reservedCredits: credits, ownerExempt: input.ownerExempt };
}

/** Settle a third-party usage row once; the shared helper refunds unused credits. */
export async function settleExternalProviderUsage(id: number, actualUsd: number, status: "succeeded" | "failed") {
  if (!Number.isFinite(actualUsd) || actualUsd < 0 || actualUsd > 100) {
    throw new Error("The provider did not report a valid final cost. The reservation must remain held for review.");
  }
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable during external usage settlement.");
  const update = await db.execute(sql`UPDATE provider_usage SET actual_usd = ${actualUsd}, status = ${status}, settled_at = NOW()
    WHERE id = ${id} AND status = 'reserved' RETURNING billing_status`);
  const row = (update as unknown as { rows?: Array<{ billing_status: string }> }).rows?.[0];
  if (!row) {
    const existing = await db.execute(sql`SELECT billing_status, status, actual_usd FROM provider_usage WHERE id = ${id} LIMIT 1`);
    const prior = (existing as unknown as { rows?: Array<{ billing_status: string; status: string; actual_usd: number | string | null }> }).rows?.[0];
    if (!prior) throw new Error("External provider usage reservation was not found.");
    if (prior.status !== status || Number(prior.actual_usd) !== actualUsd) throw new Error("External provider usage was already settled with a different result.");
    if (prior.billing_status === "reserved") return settleCustomerCreditsForUsage(id, actualUsd);
    return { status: prior.billing_status };
  }
  if (row.billing_status === "reserved") return settleCustomerCreditsForUsage(id, actualUsd);
  return { status: row.billing_status };
}
