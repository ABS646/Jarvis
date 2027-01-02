import { describe, expect, it } from "vitest";
import { calculateApifyMaximumChargeUsd, clampLeadDiscoveryLimit, isNoWebsiteLeadCandidate, leadMarketSelectors, LEAD_CITY_DEADLINE_MS } from "./chat-discovery";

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

describe("Lead Hunter candidate filtering", () => {
  it("keeps named businesses without a website even when no public contact is tagged", () => {
    expect(isNoWebsiteLeadCandidate({ name: "Cafe Example", amenity: "cafe" })).toBe(true);
  });

  it("rejects businesses with a website or no name", () => {
    expect(isNoWebsiteLeadCandidate({ name: "Cafe Example", website: "https://example.com" })).toBe(false);
    expect(isNoWebsiteLeadCandidate({ name: "Cafe Example", "contact:website": "https://example.com" })).toBe(false);
    expect(isNoWebsiteLeadCandidate({ amenity: "cafe" })).toBe(false);
  });

  it("supports the selected one-city business category", () => {
    expect(leadMarketSelectors("shop")).toEqual(['["shop"]']);
    expect(leadMarketSelectors("office")).toEqual(['["office"]']);
    expect(leadMarketSelectors("craft")).toEqual(['["craft"]']);
    expect(leadMarketSelectors("amenity")[0]).toContain("restaurant|cafe");
    expect(leadMarketSelectors("all")).toHaveLength(4);
  });

  it("stays below the configured Vercel 60-second function limit", () => {
    expect(LEAD_CITY_DEADLINE_MS).toBeLessThan(60_000);
  });
});

describe("Apify price ceiling", () => {
  it("uses the published per-item price to bound the maximum run charge", () => {
    expect(calculateApifyMaximumChargeUsd({ pricingModel: "PRICE_PER_DATASET_ITEM", pricePerUnitUsd: 0.012 }, 25)).toBe(0.3);
    expect(calculateApifyMaximumChargeUsd({ pricingModel: "PRICE_PER_DATASET_ITEM", tieredPricing: { BRONZE: { tieredPricePerUnitUsd: 0.02 } } }, 10)).toBe(0.2);
  });
  it("blocks unsupported or unpriced actors", () => {
    expect(() => calculateApifyMaximumChargeUsd({ pricingModel: "PAY_PER_EVENT" }, 10)).toThrow(/not a supported/);
    expect(() => calculateApifyMaximumChargeUsd({ pricingModel: "PRICE_PER_DATASET_ITEM" }, 10)).toThrow(/verifiable/);
    expect(() => calculateApifyMaximumChargeUsd({ pricingModel: "PRICE_PER_DATASET_ITEM", pricePerUnitUsd: 0.01 }, 26)).toThrow(/item count/);
  });
});
