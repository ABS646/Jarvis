import { describe, expect, it } from "vitest";
import { estimateOpenRouterVideoCost } from "./routers";

describe("OpenRouter video token pricing", () => {
  it("converts a USD-per-single-token video SKU to a per-million rate", () => {
    const estimate = estimateOpenRouterVideoCost({ video_tokens: "0.0000005" }, 5, "720p", false);
    expect(estimate).toBeCloseTo(0.054, 6);
  });

  it("keeps a video SKU already expressed per million tokens unchanged", () => {
    const estimate = estimateOpenRouterVideoCost({ video_tokens: "0.5" }, 5, "720p", false);
    expect(estimate).toBeCloseTo(0.054, 6);
  });
});
