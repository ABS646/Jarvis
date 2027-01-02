import { describe, expect, it } from "vitest";
import { buildRoutineReplyApproval, GMAIL_PROCESSING_LEASE_MS, isBlockedGmailSender, isDraftableLeadReply, isGmailMessageLeaseExpired, isSafeRoutineReply } from "./gmail-auto-replies";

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
    const approval = buildRoutineReplyApproval(7, "message-123", "client@example.com", "Question", "Thanks for reaching out.", 44, "thread-abc");
    expect(approval.tag).toBe("gmail_chat");
    expect(approval.risk).toBe("sensitive");
    expect(approval.idempotencyKey).toBe("gmail-auto-reply:7:message-123");
    expect(JSON.parse(approval.detail)).toMatchObject({
      kind: "gmail_chat",
      toolName: "gmail.reply_message",
      input: { messageId: "message-123", body: "Thanks for reaching out.", threadId: "thread-abc" },
      leadId: 44,
      threadId: "thread-abc",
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

describe("Gmail lead reply filtering", () => {
  it("blocks no-reply, newsletter, notification and automated mail", () => {
    expect(isBlockedGmailSender({ from: "Store <no-reply@store.example>", subject: "Thanks" })).toBe(true);
    expect(isBlockedGmailSender({ from: "News <news@store.example>", subject: "Weekly newsletter", listId: "weekly.store.example" })).toBe(true);
    expect(isBlockedGmailSender({ from: "Alerts <alerts@store.example>", subject: "Account notification" })).toBe(true);
    expect(isBlockedGmailSender({ from: "System <system@store.example>", subject: "Receipt", autoSubmitted: "auto-generated" })).toBe(true);
  });

  it("allows ordinary human senders without mailing-list headers", () => {
    expect(isBlockedGmailSender({ from: "Owner <owner@cafe.example>", subject: "Re: Website enquiry" })).toBe(false);
  });

  it("accepts a non-empty draft for a verified lead even when it needs owner review", () => {
    expect(isDraftableLeadReply({ classification: "important", confidence: 0.8, reply: "Thanks. I will review the details and get back to you." })).toBe(true);
    expect(isDraftableLeadReply({ confidence: 0.59, reply: "Thanks." })).toBe(false);
    expect(isDraftableLeadReply({ confidence: 0.9, reply: "x".repeat(4001) })).toBe(false);
  });
});
