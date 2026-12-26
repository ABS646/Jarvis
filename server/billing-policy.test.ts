import { afterEach, describe, expect, it } from "vitest";
import { quoteProviderCostCredits } from "./billing-policy";

const previousRate = process.env.BILLING_USD_NGN_RATE;
afterEach(() => {
  if (previousRate === undefined) delete process.env.BILLING_USD_NGN_RATE;
  else process.env.BILLING_USD_NGN_RATE = previousRate;
});

describe("live provider cost credit pricing", () => {
  it("converts USD provider cost using configured FX, contingency and target cost share", () => {
    process.env.BILLING_USD_NGN_RATE = "1500";
    expect(quoteProviderCostCredits(1).estimatedCredits).toBe(6000);
  });


  it("fails closed when live FX is not configured for a paid request", () => {
    delete process.env.BILLING_USD_NGN_RATE;
    expect(() => quoteProviderCostCredits(1)).toThrow(/BILLING_USD_NGN_RATE/);
  });

  it("allows a zero-cost provider settlement to refund the complete reservation", () => {
    expect(quoteProviderCostCredits(0).estimatedCredits).toBe(0);
  });

  it("rejects invalid or out-of-range provider costs", () => {
    expect(() => quoteProviderCostCredits(-1)).toThrow();
    expect(() => quoteProviderCostCredits(Number.NaN)).toThrow();
    expect(() => quoteProviderCostCredits(101)).toThrow();
  });
});
