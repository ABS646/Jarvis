import { describe, expect, it } from "vitest";
import { buildRoutineReplyApproval, GMAIL_PROCESSING_LEASE_MS, isGmailMessageLeaseExpired, isSafeRoutineReply } from "./gmail-auto-replies";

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


describe("Gmail routine reply approval", () => {
  it("creates an approval payload instead of sending a routine reply", () => {
    const approval = buildRoutineReplyApproval(7, "message-123", "client@example.com", "Question", "Thanks for reaching out.");
    expect(approval.tag).toBe("gmail_chat");
    expect(approval.risk).toBe("sensitive");
    expect(approval.idempotencyKey).toBe("gmail-auto-reply:7:message-123");
    expect(JSON.parse(approval.detail)).toMatchObject({
      kind: "gmail_chat",
      toolName: "gmail.reply_message",
      input: { messageId: "message-123", body: "Thanks for reaching out." },
      display: { to: "client@example.com", subject: "Question" },
    });
  });
});

describe("Gmail inbox processing recovery", () => {
  it("uses a bounded lease so interrupted or failed messages can be retried", () => {
    const now = Date.parse("2026-12-31T12:00:00.000Z");
    expect(GMAIL_PROCESSING_LEASE_MS).toBe(15 * 60_000);
    expect(isGmailMessageLeaseExpired(new Date(now - GMAIL_PROCESSING_LEASE_MS - 1), now)).toBe(true);
    expect(isGmailMessageLeaseExpired(new Date(now - 60_000), now)).toBe(false);
    expect(isGmailMessageLeaseExpired("not-a-date", now)).toBe(false);
  });
});
