import { describe, expect, it } from "vitest";
import { backgroundRetryDelayMs, clampLeadCampaignCapacity, MARKETS_PER_BATCH, MAX_BACKGROUND_JOB_ATTEMPTS } from "./worker";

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


describe("Lead Hunter campaign capacity", () => {
  it("clamps legacy 500-lead jobs to the current 100-lead limit", () => {
    expect(clampLeadCampaignCapacity(0, 500)).toEqual({ totalSaved: 0, remaining: 100 });
  });

  it("does not allow a resumed campaign to exceed 100 total leads", () => {
    expect(clampLeadCampaignCapacity(60, 80)).toEqual({ totalSaved: 60, remaining: 40 });
  });

  it("returns no remaining capacity once 100 leads have been saved", () => {
    expect(clampLeadCampaignCapacity(120, 20)).toEqual({ totalSaved: 100, remaining: 0 });
    expect(clampLeadCampaignCapacity(100, 500)).toEqual({ totalSaved: 100, remaining: 0 });
  });
});

describe("Lead Hunter city execution", () => {
  it("limits each advance request to one city", () => {
    expect(MARKETS_PER_BATCH).toBe(1);
  });
});
