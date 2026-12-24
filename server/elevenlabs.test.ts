import { describe, expect, it } from "vitest";
import { validateNarrationText } from "./elevenlabs";

describe("validateNarrationText", () => {
  it("trims whitespace and returns the billable text", () => {
    expect(validateNarrationText("  A short narration script.  ")).toBe("A short narration script.");
  });
  it("rejects blank scripts", () => {
    expect(() => validateNarrationText("   ")).toThrow();
  });
  it("rejects scripts beyond the provider integration limit", () => {
    expect(() => validateNarrationText("x".repeat(10001))).toThrow();
  });
  it("accepts the configured maximum length", () => {
    expect(validateNarrationText("x".repeat(10000))).toHaveLength(10000);
  });
});
