import { describe, expect, it } from "vitest";
import { readJsonResponse } from "./http";

describe("Lead Hunter provider response parsing", () => {
  it("parses valid JSON responses", async () => {
    const response = new Response(JSON.stringify([{ boundingbox: ["1", "2", "3", "4"] }]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    await expect(readJsonResponse<Array<{ boundingbox: string[] }>>(response, "Location lookup"))
      .resolves.toEqual([{ boundingbox: ["1", "2", "3", "4"] }]);
  });

  it("reports a readable error when a provider returns plain text", async () => {
    const response = new Response("Upstream service temporarily unavailable", { status: 200 });
    await expect(readJsonResponse(response, "Restaurant map search"))
      .rejects.toThrow("Restaurant map search returned a non-JSON response (HTTP 200). Response: Upstream service temporarily unavailable");
  });

  it("includes provider status and a bounded response preview for HTTP errors", async () => {
    const response = new Response("Too many requests", { status: 429 });
    await expect(readJsonResponse(response, "Restaurant map search"))
      .rejects.toThrow("Restaurant map search returned HTTP 429: Too many requests");
  });
});
