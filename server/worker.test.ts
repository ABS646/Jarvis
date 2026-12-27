import { describe, expect, it } from "vitest";
import { backgroundRetryDelayMs, MAX_BACKGROUND_JOB_ATTEMPTS } from "./worker";

describe("background job retry policy", () => {
  it("uses bounded exponential backoff", () => {
    expect(backgroundRetryDelayMs(1)).toBe(30_000);
    expect(backgroundRetryDelayMs(2)).toBe(60_000);
    expect(backgroundRetryDelayMs(3)).toBe(120_000);
    expect(backgroundRetryDelayMs(4)).toBe(240_000);
  });

  it("caps attempts and delay inputs", () => {
    expect(MAX_BACKGROUND_JOB_ATTEMPTS).toBe(4);
    expect(backgroundRetryDelayMs(100)).toBe(240_000);
    expect(backgroundRetryDelayMs(0)).toBe(30_000);
  });
});
