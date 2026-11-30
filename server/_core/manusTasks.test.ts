import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createManusChatTask,
  createManusConversationToken,
  pollManusChatTask,
  toManusContent,
  verifyManusConversationToken,
} from "./manusTasks";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Manus v2 chat adapter", () => {
  it("creates a private lite task with connectors disabled and keeps the API key server-side", async () => {
    vi.stubEnv("MANUS_API_KEY", "unit-test-key");
    vi.stubEnv("MANUS_API_URL", "https://api.manus.ai");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, task_id: "task-test" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(createManusChatTask("Hello, J.A.R.V.I.S", "J.A.R.V.I.S conversation")).resolves.toBe("task-test");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    expect(url).toBe("https://api.manus.ai/v2/task.create");
    expect(new Headers(init.headers).get("x-manus-api-key")).toBe("unit-test-key");
    expect(payload).toMatchObject({ share_visibility: "private", agent_profile: "lite", interactive_mode: true, message: { connectors: [] } });
  });

  it("converts base64 file and image attachments to the documented Manus format", () => {
    const content = toManusContent([
      { type: "text", text: "Review these." },
      { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=", filename: "evidence.png" } },
      { type: "file_url", file_url: { url: "data:audio/webm;base64,aGVsbG8=", mime_type: "audio/webm", filename: "note.webm" } },
    ]);
    expect(content).toEqual([
      { type: "text", text: "Review these." },
      { type: "file", file_data: "data:image/png;base64,aGVsbG8=", filename: "evidence.png", mime_type: "image/png" },
      { type: "voice", file_data: "data:audio/webm;base64,aGVsbG8=", filename: "note.webm", mime_type: "audio/webm" },
    ]);
  });

  it("rejects conversation tokens belonging to another authenticated owner", async () => {
    vi.stubEnv("MANUS_TASK_TOKEN_SECRET", "test-signing-secret-that-is-long-enough");
    const token = await createManusConversationToken("task-test", "supabase-user-1");
    await expect(verifyManusConversationToken(token, "supabase-user-1")).resolves.toBe("task-test");
    await expect(verifyManusConversationToken(token, "supabase-user-2")).rejects.toThrow();
  });

  it("does not treat stopped tasks with unknown background-job state as complete", async () => {
    vi.stubEnv("MANUS_API_KEY", "unit-test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, messages: [{ type: "assistant_message", assistant_message: { content: "A result" } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, task: { status: "stopped" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(pollManusChatTask("task-test")).resolves.toEqual({ status: "pending" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns a result only when the task stopped and background jobs are explicitly finished", async () => {
    vi.stubEnv("MANUS_API_KEY", "unit-test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, messages: [{ type: "assistant_message", assistant_message: { content: "Ready." } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, task: { status: "stopped", has_running_background_jobs: false } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(pollManusChatTask("task-test")).resolves.toEqual({ status: "complete", message: "Ready." });
  });
});
