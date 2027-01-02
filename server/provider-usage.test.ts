import { describe, expect, it } from "vitest";
import { estimateMaximumRequestCost, MAX_PROVIDER_INPUT_BYTES, MAX_PROVIDER_IMAGE_PRICE_USD } from "./provider-usage";
import { calculateCreditSettlement } from "./billing-policy";

describe("multimodal provider spend limits", () => {
  it("accepts payload sizes required by the unified media upload limit", () => {
    const audioBytes = 2.5 * 1024 * 1024;
    const encodedChatPayloadBytes = Math.floor(3.6 * 1024 * 1024);
    expect(MAX_PROVIDER_INPUT_BYTES).toBe(4 * 1024 * 1024);
    expect(estimateMaximumRequestCost(audioBytes, 600)).toBeGreaterThan(0);
    expect(estimateMaximumRequestCost(encodedChatPayloadBytes, 1024)).toBeGreaterThan(0);
  });

  it("includes the maximum per-image provider price in the reservation", () => {
    const textOnly = estimateMaximumRequestCost(1000, 100);
    const withOneImage = estimateMaximumRequestCost(1000, 100, 1);
    expect(withOneImage - textOnly).toBeCloseTo(MAX_PROVIDER_IMAGE_PRICE_USD, 6);
  });

  it("rejects invalid image counts", () => {
    expect(() => estimateMaximumRequestCost(1000, 100, -1)).toThrow("too many images");
    expect(() => estimateMaximumRequestCost(1000, 100, 271)).toThrow("too many images");
  });

  it("still rejects payloads above the hard provider-input ceiling", () => {
    expect(() => estimateMaximumRequestCost(MAX_PROVIDER_INPUT_BYTES + 1, 1)).toThrow("request is too large");
  });
});
describe("shared wallet video settlement", () => {
  it("settles actual provider cost and refunds unused reserved credits", () => {
    const result = calculateCreditSettlement(20_858, 0.42, 1_390.51);
    expect(result.actualCredits).toBe(5_841);
    expect(result.refundCredits).toBe(15_017);
    expect(result.additionalCredits).toBe(0);
    expect(result.actualCredits + result.refundCredits).toBe(20_858);
  });
  it("never represents an insufficient customer balance as a negative wallet refund", () => {
    const result = calculateCreditSettlement(5_000, 0.42, 1_390.51);
    expect(result.additionalCredits).toBeGreaterThan(0);
    expect(result.refundCredits).toBe(0);
    expect(result.actualCredits).toBeGreaterThanOrEqual(5_000);
  });
});
