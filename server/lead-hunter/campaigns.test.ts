import { describe, expect, it } from "vitest";
import { hasExplicitLeadStopIntent, hasLeadCampaignStatusIntent, isLeadHunterOwner, LEAD_OUTREACH_CHANNELS } from "./campaigns";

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


describe("Lead Hunter outreach channel policy", () => {
  it("permits Gmail email only; WhatsApp and calls stay disabled", () => {
    expect(LEAD_OUTREACH_CHANNELS).toEqual(["email"]);
    expect(LEAD_OUTREACH_CHANNELS).not.toContain("whatsapp");
    expect(LEAD_OUTREACH_CHANNELS).not.toContain("call");
  });
});

describe("Lead Hunter status intent", () => {
  it("detects requests for actual campaign progress", () => {
    expect(hasLeadCampaignStatusIntent("What is the Lead Hunter campaign status?")).toBe(true);
    expect(hasLeadCampaignStatusIntent("How many leads has the campaign found?")).toBe(true);
    expect(hasLeadCampaignStatusIntent("How many leads have you found?")).toBe(true);
    expect(hasLeadCampaignStatusIntent("Show Lead Hunter progress")).toBe(true);
  });

  it("does not classify unrelated requests as campaign status", () => {
    expect(hasLeadCampaignStatusIntent("Continue the Lead Hunter campaign")).toBe(false);
    expect(hasLeadCampaignStatusIntent("Find restaurants in Amman")).toBe(false);
  });
});


describe("Lead Hunter owner authorization", () => {
  it("requires both the admin role and the configured owner email", () => {
    expect(isLeadHunterOwner({ role: "admin", email: "owner@example.com" }, "owner@example.com")).toBe(true);
    expect(isLeadHunterOwner({ role: "user", email: "owner@example.com" }, "owner@example.com")).toBe(false);
    expect(isLeadHunterOwner({ role: "admin", email: "other@example.com" }, "owner@example.com")).toBe(false);
    expect(isLeadHunterOwner({ role: "admin", email: "owner@example.com" }, "")).toBe(false);
  });
});
