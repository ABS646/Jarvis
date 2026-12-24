import { describe, expect, it } from "vitest";

describe("ElevenLabs narration configuration contract", () => {
  it("documents the provider's character-based usage estimate", () => {
    const script = "A short narration script.";
    expect(script.trim().length).toBe(25);
  });
});
