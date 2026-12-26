import { sql } from "drizzle-orm";
import { getDb } from "./db";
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
  // A UTF-8 byte upper bound is deliberately used for prompt tokens. This also
  // covers base64 image, PDF, audio and video payloads in the unified chat request.
  // OpenRouter provider.max_price then bounds the per-token rate for both directions.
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
    const inserted = await db.execute(sql`INSERT INTO provider_usage (user_id, provider, model, reserved_usd, status)
      VALUES (${input.userId}, 'openrouter', ${input.model}, ${reservedUsd}, 'reserved')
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
    const inserted = await db.execute(sql`INSERT INTO provider_usage (user_id, provider, model, reserved_usd, status)
      VALUES (${input.userId}, ${input.provider ?? "openrouter-video"}, ${input.model}, ${reservedUsd}, 'reserved')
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
