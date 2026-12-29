import { sql } from "drizzle-orm";
import { getDb } from "./db";

export type OutboundKillSwitchState = {
  paused: boolean;
  reason: string;
  updatedAt: Date | null;
};

export async function getOutboundKillSwitchState(): Promise<OutboundKillSwitchState> {
  const db = await getDb();
  if (!db) return { paused: true, reason: "Database unavailable; outbound sending is blocked.", updatedAt: null };
  try {
    const result = await db.execute(sql`
      SELECT paused, reason, updated_at AS "updatedAt"
      FROM outbound_kill_switch WHERE id = 1 LIMIT 1
    `);
    const row = (result.rows ?? [])[0] as { paused: boolean; reason: string | null; updatedAt: Date | null } | undefined;
    if (!row) return { paused: true, reason: "Kill switch row is missing; outbound sending is blocked.", updatedAt: null };
    return { paused: row.paused !== false, reason: row.reason ?? "", updatedAt: row.updatedAt ?? null };
  } catch {
    return { paused: true, reason: "Kill switch could not be checked; outbound sending is blocked.", updatedAt: null };
  }
}

export async function assertOutboundEnabled(): Promise<void> {
  const state = await getOutboundKillSwitchState();
  if (state.paused) throw new Error(state.reason || "Outbound sending is paused by the owner.");
}

export async function setOutboundKillSwitchState(paused: boolean, reason: string, actorUserId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is unavailable; kill switch was not changed.");
  await db.execute(sql`
    INSERT INTO outbound_kill_switch (id, paused, reason, updated_by, updated_at)
    VALUES (1, ${paused}, ${reason.slice(0, 500)}, ${actorUserId}, now())
    ON CONFLICT (id) DO UPDATE SET
      paused = EXCLUDED.paused,
      reason = EXCLUDED.reason,
      updated_by = EXCLUDED.updated_by,
      updated_at = now()
  `);
  return getOutboundKillSwitchState();
}
