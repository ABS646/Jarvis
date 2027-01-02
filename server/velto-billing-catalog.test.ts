import { describe, expect, it } from "vitest";
import {
  calculateVeltoPlanEconomics,
  getVeltoProviderFeeRate,
  quoteVeltoUsageCredits,
  VELTO_PLANS,
  VELTO_TOP_UP,
} from "./velto-billing-catalog";

describe("VELTO AI unified billing catalogue", () => {
  it("contains the approved four plans and daily allowances", () => {
    expect(VELTO_PLANS).toMatchObject({
      starter: { monthlyPrice: 0, dailyCredits: 100 },
      pro: { monthlyPrice: 15_000, dailyCredits: 2_300 },
      ultra: { currency: "USD", monthlyPrice: 39.99, dailyCredits: 8_700 },
      max: { currency: "USD", monthlyPrice: 99.99, dailyCredits: 21_900 },
    });
    expect(VELTO_TOP_UP).toEqual({ credits: 10_000, priceNgn: 3_000 });
  });

  it("includes OpenRouter's 5.5% fee but does not apply it to Apify", () => {
    expect(getVeltoProviderFeeRate("openrouter")).toBe(0.055);
    expect(quoteVeltoUsageCredits({ provider: "openrouter", providerCostNgn: 100 })).toMatchObject({
      credits: 1_055,
      providerFeeNgn: 5.5,
      totalCostNgn: 105.5,
    });
    expect(quoteVeltoUsageCredits({ provider: "apify", providerCostNgn: 100 }).credits).toBe(1_000);
  });

  it("fails closed for providers without a configured fee policy", () => {
    expect(() => quoteVeltoUsageCredits({ provider: "unknown-provider", providerCostNgn: 1 })).toThrow(/not configured/);
  });

  it("calculates the approved monthly maximum-use economics", () => {
    expect(calculateVeltoPlanEconomics("pro", 1_390.51).grossMargin).toBeCloseTo(0.5147, 3);
    expect(calculateVeltoPlanEconomics("ultra", 1_390.51).grossMargin).toBeCloseTo(0.5048, 3);
    expect(calculateVeltoPlanEconomics("max", 1_390.51).grossMargin).toBeCloseTo(0.5015, 3);
  });

  it("requires a valid exchange rate and billing period", () => {
    expect(() => calculateVeltoPlanEconomics("ultra", 0)).toThrow(/USD\/NGN/);
    expect(() => calculateVeltoPlanEconomics("pro", 1_500, 0)).toThrow(/Billing days/);
  });
});
