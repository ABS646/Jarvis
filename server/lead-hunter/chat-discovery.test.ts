import { describe, expect, it } from "vitest";
import { clampLeadDiscoveryLimit } from "./chat-discovery";

describe("Lead Hunter discovery hard limit", () => {
  it("preserves small remaining limits instead of forcing a five-lead minimum", () => {
    expect(clampLeadDiscoveryLimit(1)).toBe(1);
    expect(clampLeadDiscoveryLimit(4)).toBe(4);
    expect(clampLeadDiscoveryLimit(5)).toBe(5);
  });

  it("does not discover when no capacity remains", () => {
    expect(clampLeadDiscoveryLimit(0)).toBe(0);
    expect(clampLeadDiscoveryLimit(-3)).toBe(0);
  });

  it("caps oversized and invalid limits safely", () => {
    expect(clampLeadDiscoveryLimit(500)).toBe(100);
    expect(clampLeadDiscoveryLimit(Number.NaN)).toBe(0);
  });
});
