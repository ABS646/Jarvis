import { describe, expect, it } from "vitest";
import { scoreLead } from "./scoring";

describe("Lead Hunter scoring", () => {
  it("scores a reachable no-website business using the agreed formula", () => {
    expect(scoreLead({
      hasWebsite: false,
      hasActiveSocial: true,
      hasReachableContact: true,
      industryFit: true,
    })).toEqual({
      score: 75,
      qualified: true,
      reasons: [
        "No website found",
        "Public social presence found",
        "Public contact channel available",
        "Industry fits website or customer-support services",
      ],
    });
  });

  it("deducts for existing AI chat and rejects low-scoring leads", () => {
    expect(scoreLead({
      hasWebsite: true,
      weakWebsite: true,
      hasReachableContact: false,
      industryFit: true,
      hasAiChat: true,
    })).toMatchObject({ score: 5, qualified: false });
  });

  it("keeps a strong no-website business even when public contact details are missing", () => {
    expect(scoreLead({
      hasWebsite: false,
      hasReachableContact: false,
      industryFit: true,
    })).toMatchObject({ score: 50, qualified: true });
  });

  it("discards a low-scoring lead even when it is reachable", () => {
    expect(scoreLead({
      hasWebsite: true,
      hasReachableContact: true,
      industryFit: false,
    })).toMatchObject({ score: 10, qualified: false });
  });
});
