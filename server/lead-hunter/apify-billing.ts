export type ApifyRunBillingReservation = { id: number; reservedUsd: number };
export type ApifyRunResult = { id?: string; status?: string; defaultDatasetId?: string; usageTotalUsd?: number | null };

export class ApifyRunRejectedError extends Error {
  readonly definitive = true;
  constructor(message: string) { super(message); this.name = "ApifyRunRejectedError"; }
}

/**
 * Orchestrate reserve -> run -> settle. A timeout or ambiguous transport error
 * deliberately leaves the reservation held; only a definite pre-run rejection
 * releases the reservation at zero cost.
 */
export async function executeBilledApifyRun(input: {
  reserve: () => Promise<ApifyRunBillingReservation>;
  run: () => Promise<ApifyRunResult>;
  settle: (reservationId: number, actualUsd: number, status: "succeeded" | "failed") => Promise<unknown>;
  hold: (reservationId: number, actualUsd: number | null, runId?: string) => Promise<unknown>;
}) {
  const reservation = await input.reserve();
  let result: ApifyRunResult;
  try {
    result = await input.run();
  } catch (error) {
    if (error instanceof ApifyRunRejectedError) {
      await input.settle(reservation.id, 0, "failed");
      await input.hold(reservation.id, 0);
    } else {
      await input.hold(reservation.id, null);
    }
    throw error;
  }
  const actualUsd = result.usageTotalUsd;
  if (typeof actualUsd !== "number" || !Number.isFinite(actualUsd) || actualUsd < 0) {
    await input.hold(reservation.id, null, result.id);
    throw new Error("Apify run " + String(result.id ?? "unknown") + " did not report final usageTotalUsd. The full reservation remains held for reconciliation.");
  }
  const succeeded = result.status === "SUCCEEDED";
  await input.settle(reservation.id, actualUsd, succeeded ? "succeeded" : "failed");
  await input.hold(reservation.id, actualUsd, result.id);
  if (!succeeded) throw new Error("Apify run " + String(result.id ?? "unknown") + " ended with status " + String(result.status ?? "unknown") + ".");
  return { reservation, result, actualUsd };
}
