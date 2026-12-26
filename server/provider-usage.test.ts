import { describe, expect, it } from "vitest";
import { estimateMaximumRequestCost, MAX_PROVIDER_INPUT_BYTES, MAX_PROVIDER_IMAGE_PRICE_USD } from "./provider-usage";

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