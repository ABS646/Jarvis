import { describe, expect, it } from "vitest";
import { normalizeSceneDurations, splitSceneForProvider, validatePublicMediaUrl } from "./video-pipeline";

const scene = (durationSeconds: number) => ({
  title: "Scene", caption: "Caption", visual: "Visual", accent: "#59e7ff", durationSeconds,
});

describe("normalizeSceneDurations", () => {
  it("allocates an exact total without negative durations", () => {
    const result = normalizeSceneDurations([scene(1), scene(1), scene(98)], 4);
    expect(result.map(item => item.durationSeconds)).toEqual([1, 1, 2]);
    expect(result.reduce((sum, item) => sum + item.durationSeconds, 0)).toBe(4);
  });
  it("normalizes long plans exactly", () => {
    const result = normalizeSceneDurations([scene(5), scene(10), scene(15)], 600);
    expect(result.map(item => item.durationSeconds)).toEqual([100, 200, 300]);
  });
  it("rejects invalid totals and invalid scene timings", () => {
    expect(() => normalizeSceneDurations([scene(1), scene(1)], 601)).toThrow();
    expect(() => normalizeSceneDurations([scene(1), scene(0)], 10)).toThrow();
  });
});

describe("splitSceneForProvider", () => {
  it("splits a scene into clips no longer than the provider limit", () => {
    const result = splitSceneForProvider({ durationSeconds: 71 }, 30);
    expect(result.map(item => item.durationSeconds)).toEqual([30, 30, 11]);
    expect(result.reduce((sum, item) => sum + item.durationSeconds, 0)).toBe(71);
  });
});

describe("validatePublicMediaUrl", () => {
  it("accepts public HTTPS media URLs", () => {
    expect(validatePublicMediaUrl("https://cdn.example.com/video.mp4")).toBe("https://cdn.example.com/video.mp4");
  });
  it("rejects insecure and private destinations", () => {
    expect(() => validatePublicMediaUrl("http://example.com/a.mp4")).toThrow();
    expect(() => validatePublicMediaUrl("https://127.0.0.1/a.mp4")).toThrow();
    expect(() => validatePublicMediaUrl("https://user:pass@example.com/a.mp4")).toThrow();
  });
});
