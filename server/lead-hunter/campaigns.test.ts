import { describe, expect, it } from "vitest";
import { hasExplicitLeadStopIntent } from "./campaigns";

describe("Lead Hunter stop intent", () => {
  it("allows an explicit request to stop the campaign", () => {
    expect(hasExplicitLeadStopIntent("Stop the Lead Hunter campaign")).toBe(true);
    expect(hasExplicitLeadStopIntent("Please cancel the lead search")).toBe(true);
  });

  it("does not interpret continue or resume as a stop request", () => {
    expect(hasExplicitLeadStopIntent("Continue the Lead Hunter campaign")).toBe(false);
    expect(hasExplicitLeadStopIntent("Resume the search and keep going")).toBe(false);
  });

  it("does not stop a campaign for an unrelated message", () => {
    expect(hasExplicitLeadStopIntent("How many leads have you found?")).toBe(false);
  });
});
