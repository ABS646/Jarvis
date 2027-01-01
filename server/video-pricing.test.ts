import { describe, expect, it } from "vitest";
import { estimateOpenRouterVideoCost } from "./routers";

const seedanceSkus = {
  video_tokens: "0.0000035",
  video_tokens_without_audio: "0.0000035",
  video_tokens_with_video_input: "0.0000021",
};

describe("Seedance 2.0 Mini video-token pricing", () => {
  it.each([
    [5, 0.378],
    [10, 0.756],
    [15, 1.134],
  ])("estimates %i seconds of 720p video with audio at $%s", (duration, expected) => {
    expect(estimateOpenRouterVideoCost(seedanceSkus, duration, "720p", true)).toBe(expected);
  });

  it("uses a published audio-specific token price when one exists", () => {
    expect(estimateOpenRouterVideoCost({
      ...seedanceSkus,
      video_tokens_with_audio: "0.000004",
    }, 15, "720p", true)).toBe(1.296);
  });

  it("fails closed when a separate audio price exists but is unreadable", () => {
    expect(() => estimateOpenRouterVideoCost({
      ...seedanceSkus,
      video_tokens_with_audio: "not-a-price",
    }, 15, "720p", true)).toThrow("safe matching price");
  });

  it("fails closed when neither an audio-specific nor generic token price is valid", () => {
    expect(() => estimateOpenRouterVideoCost({
      video_tokens_without_audio: "0.0000035",
      video_tokens_with_video_input: "0.0000021",
    }, 15, "720p", true)).toThrow("safe matching price");
  });
});
