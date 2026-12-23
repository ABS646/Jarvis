import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { ENV } from "./_core/env";

const RESERVATION_USD = 0.05;

export type SpendReservation = { id: number; reservedUsd: number };

/**
 * Reserves a conservative per-request amount before contacting OpenRouter.
 * The singleton row update is atomic, so parallel requests cannot pass the cap.
 * A zero/unset budget fails closed. Set JARVIS_PROVIDER_BUDGET_USD explicitly.
 */
export async function reserveProviderSpend(input: { userId: number | null; model: string }): Promise<SpendReservation> {
  const db = await getDb();
  if (!db) throw new Error("Provider spending is blocked because the billing database is unavailable.");
  const budget = ENV.jarvisProviderBudgetUsd;
  if (budget <= 0) throw new Error("Paid AI requests are paused. The owner must configure the J.A.R.V.I.S provider budget first.");
  await db.execute(sql`INSERT INTO provider_budget (id, budget_usd, spent_usd, reserved_usd)
    VALUES (1, ${budget}, 0, 0) ON CONFLICT (id) DO UPDATE SET budget_usd = EXCLUDED.budget_usd`);
  const reserved = await db.execute(sql`UPDATE provider_budget
    SET reserved_usd = reserved_usd + ${RESERVATION_USD}, updated_at = NOW()
    WHERE id = 1 AND spent_usd + reserved_usd + ${RESERVATION_USD} <= budget_usd
    RETURNING id`);
  const rows = (reserved as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
  if (!rows.length) throw new Error("J.A.R.V.I.S provider budget reached. No paid request was sent.");
  try {
    const inserted = await db.execute(sql`INSERT INTO provider_usage (user_id, provider, model, reserved_usd, status)
      VALUES (${input.userId}, 'openrouter', ${input.model}, ${RESERVATION_USD}, 'reserved')
      RETURNING id`);
    const usageRows = (inserted as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
    if (!usageRows[0]) throw new Error("Could not create provider usage ledger entry.");
    return { id: Number(usageRows[0].id), reservedUsd: RESERVATION_USD };
  } catch (error) {
    await db.execute(sql`UPDATE provider_budget
      SET reserved_usd = GREATEST(0, reserved_usd - ${RESERVATION_USD}), updated_at = NOW()
      WHERE id = 1`);
    throw error;
  }
}

export async function settleProviderSpend(id: number, actualUsd: number, status: "succeeded" | "failed", totalTokens = 0) {
  const db = await getDb();
  if (!db) throw new Error("Billing database unavailable while settling provider usage.");
  const safeCost = Number.isFinite(actualUsd) ? Math.max(0, actualUsd) : 0;
  const result = await db.execute(sql`UPDATE provider_usage
    SET actual_usd = ${safeCost}, total_tokens = ${Math.max(0, totalTokens)}, status = ${status}, settled_at = NOW()
    WHERE id = ${id} AND status = 'reserved'
    RETURNING reserved_usd`);
  const rows = (result as unknown as { rows?: Array<{ reserved_usd: string | number }> }).rows ?? [];
  if (!rows[0]) return;
  await db.execute(sql`UPDATE provider_budget
    SET reserved_usd = GREATEST(0, reserved_usd - ${Number(rows[0].reserved_usd)}),
        spent_usd = spent_usd + ${safeCost}, updated_at = NOW()
    WHERE id = 1`);
}
