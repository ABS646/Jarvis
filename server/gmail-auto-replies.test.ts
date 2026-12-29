import { describe, expect, it } from "vitest";
import { isSafeRoutineReply } from "./gmail-auto-replies";

describe("Gmail auto-reply safety gate", () => {
  it("allows only high-confidence short routine replies", () => {
    expect(isSafeRoutineReply({ classification: "routine", confidence: 0.95, reply: "Thanks for reaching out. I received your message." })).toBe(true);
  });

  it("escalates important, uncertain, empty and overlong replies", () => {
    expect(isSafeRoutineReply({ classification: "important", confidence: 1, reply: "I will do that." })).toBe(false);
    expect(isSafeRoutineReply({ classification: "routine", confidence: 0.89, reply: "Thanks." })).toBe(false);
    expect(isSafeRoutineReply({ classification: "routine", confidence: 0.99, reply: " " })).toBe(false);
    expect(isSafeRoutineReply({ classification: "routine", confidence: 0.99, reply: "x".repeat(1501) })).toBe(false);
  });
});
