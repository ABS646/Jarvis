import { afterEach, describe, expect, it, vi } from "vitest";
import { createGmailDraft, encodeSubject, getGmailMessage, listGmailMessages } from "./gmail";

afterEach(() => vi.unstubAllGlobals());

describe("Gmail API adapters", () => {
  it("searches the mailbox and reads the matching message", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ messages: [{ id: "message-1", threadId: "thread-1" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "message-1",
        threadId: "thread-1",
        snippet: "Project update",
        payload: { headers: [
          { name: "From", value: "sender@example.com" },
          { name: "To", value: "owner@example.com" },
          { name: "Subject", value: "Project update" },
          { name: "Date", value: "Mon, 29 Dec 2026 08:00:00 +0000" },
        ], mimeType: "text/plain", body: { data: Buffer.from("Hello from the test mailbox").toString("base64url") } },
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const search = await listGmailMessages("test-access-token", "in:inbox project", 5);
    const message = await getGmailMessage("test-access-token", search.messages![0].id);

    expect(search.messages).toHaveLength(1);
    expect(message.subject).toBe("Project update");
    expect(message.body).toBe("Hello from the test mailbox");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer test-access-token" });
  });

  it("creates a saved Gmail draft and never calls the send endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "draft-test-123",
      message: { id: "message-test-123", threadId: "thread-test-123" },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await createGmailDraft("test-access-token", {
      to: "recipient@example.com",
      subject: "J.A.R.V.I.S draft test",
      body: "This is a test draft. It must not be sent.",
    });

    expect(result.id).toBe("draft-test-123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/users/me/drafts");
    expect(url).not.toContain("/messages/send");
    expect(init.method).toBe("POST");
    const payload = JSON.parse(String(init.body));
    expect(payload.message.raw).toBeTruthy();
    const decoded = Buffer.from(payload.message.raw, "base64url").toString("utf8");
    expect(decoded).toContain("To: recipient@example.com");
    expect(decoded).toContain("Subject: J.A.R.V.I.S draft test");
    expect(decoded).toContain("This is a test draft. It must not be sent.");
  });
});

describe("Gmail MIME handling", () => {
  it("extracts readable text from HTML-only messages", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "html-message", threadId: "html-thread",
      payload: { mimeType: "text/html", body: { data: Buffer.from("<html><style>.x{}</style><p>Hello &amp; welcome</p><p>مرحبا</p></html>").toString("base64url") } },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const message = await getGmailMessage("test-access-token", "html-message");
    expect(message.body).toContain("Hello & welcome");
    expect(message.body).toContain("مرحبا");
    expect(message.body).not.toContain("<p>");
  });

  it("MIME-encodes non-ASCII subjects while leaving ASCII unchanged", () => {
    expect(encodeSubject("Project update")).toBe("Project update");
    const encoded = encodeSubject("تحديث المشروع");
    expect(encoded.startsWith("=?UTF-8?B?")).toBe(true);
    const firstWord = encoded.match(/=\?UTF-8\?B\?([^?]+)\?=/)?.[1] ?? "";
    expect(Buffer.from(firstWord, "base64").toString("utf8")).toBe("تحديث المشروع");
  });
});
