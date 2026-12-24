import { describe, expect, it } from "vitest";
import { estimateMaximumRequestCost, MAX_PROVIDER_INPUT_BYTES } from "./provider-usage";

describe("multimodal provider spend limits", () => {
  it("accepts payload sizes required by the unified media upload limit", () => {
    const audioBytes = 2.5 * 1024 * 1024;
    const encodedChatPayloadBytes = Math.floor(3.6 * 1024 * 1024);
    expect(MAX_PROVIDER_INPUT_BYTES).toBe(4 * 1024 * 1024);
    expect(estimateMaximumRequestCost(audioBytes, 600)).toBeGreaterThan(0);
    expect(estimateMaximumRequestCost(encodedChatPayloadBytes, 1024)).toBeGreaterThan(0);
  });

  it("still rejects payloads above the hard provider-input ceiling", () => {
    expect(() => estimateMaximumRequestCost(MAX_PROVIDER_INPUT_BYTES + 1, 1)).toThrow("request is too large");
  });
});