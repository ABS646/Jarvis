import { describe, expect, it, vi } from "vitest";
import { ApifyRunRejectedError, executeBilledApifyRun } from "./apify-billing";
import { calculateCreditSettlement } from "../billing-policy";

describe("Apify shared-wallet billing orchestration", () => {
  it("reserves before the run, settles actual usage, and returns the unused reservation for refund", async () => {
    const order: string[] = [];
    const settle = vi.fn(async (_id: number, actual: number, status: "succeeded" | "failed") => { order.push("settle:" + actual + ":" + status); });
    const hold = vi.fn(async (_id: number, actual: number | null) => { order.push("platform:" + actual); });
    const result = await executeBilledApifyRun({
      reserve: async () => { order.push("reserve"); return { id: 7, reservedUsd: 1.5 }; },
      run: async () => { order.push("run"); return { id: "run-1", status: "SUCCEEDED", usageTotalUsd: 0.42, defaultDatasetId: "dataset-1" }; },
      settle, hold,
    });
    expect(order).toEqual(["reserve", "run", "settle:0.42:succeeded", "platform:0.42"]);
    expect(result.actualUsd).toBe(0.42);
    expect(settle).toHaveBeenCalledTimes(1);
    const credits = calculateCreditSettlement(20_858, 0.42, 1_390.51);
    expect(credits.refundCredits).toBeGreaterThan(0);
    expect(credits.actualCredits + credits.refundCredits).toBe(20_858);
  });

  it("does not run the provider when the wallet cannot reserve credits", async () => {
    const run = vi.fn(async () => ({ id: "must-not-run", status: "SUCCEEDED", usageTotalUsd: 0 }));
    await expect(executeBilledApifyRun({
      reserve: async () => { throw new Error("Insufficient credits"); },
      run,
      settle: async () => undefined,
      hold: async () => undefined,
    })).rejects.toThrow(/Insufficient credits/);
    expect(run).not.toHaveBeenCalled();
  });

  it("releases a definite rejected submission without charging the customer", async () => {
    const settle = vi.fn(async () => undefined);
    const hold = vi.fn(async () => undefined);
    await expect(executeBilledApifyRun({
      reserve: async () => ({ id: 8, reservedUsd: 1 }),
      run: async () => { throw new ApifyRunRejectedError("HTTP 400"); },
      settle, hold,
    })).rejects.toThrow("HTTP 400");
    expect(settle).toHaveBeenCalledWith(8, 0, "failed");
    expect(hold).toHaveBeenCalledWith(8, 0);
  });

  it("holds the full reservation after a timeout or ambiguous transport failure", async () => {
    const settle = vi.fn(async () => undefined);
    const hold = vi.fn(async () => undefined);
    await expect(executeBilledApifyRun({
      reserve: async () => ({ id: 9, reservedUsd: 1 }),
      run: async () => { throw new Error("AbortError"); },
      settle, hold,
    })).rejects.toThrow("AbortError");
    expect(settle).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledWith(9, null);
  });

  it("holds the reservation when Apify omits its final cost", async () => {
    const settle = vi.fn(async () => undefined);
    const hold = vi.fn(async () => undefined);
    await expect(executeBilledApifyRun({
      reserve: async () => ({ id: 10, reservedUsd: 1 }),
      run: async () => ({ id: "run-2", status: "SUCCEEDED", usageTotalUsd: null }),
      settle, hold,
    })).rejects.toThrow(/usageTotalUsd/);
    expect(settle).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledWith(10, null, "run-2");
  });
});
