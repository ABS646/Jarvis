import { afterEach, describe, expect, it, vi } from "vitest";
import { invokeGemini, verifyGeminiModel } from "./gemini";

const makeResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Gemini provider", () => {
  it("sends Google REST generateContent format and joins text response parts", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-server-key");
    vi.stubEnv("GEMINI_MODEL", "gemini-4-hydrogen");
    const fetchMock = vi.fn().mockResolvedValue(makeResponse({
      responseId: "response-123",
      modelVersion: "gemini-4-hydrogen-001",
      candidates: [{
        finishReason: "STOP",
        content: { parts: [{ text: "Hello " }, { text: "internal thought", thought: true }, { text: "there." }] },
      }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await invokeGemini({
      messages: [
        { role: "system", content: "Be concise." },
        { role: "user", content: [
          { type: "text", text: "Describe this." },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA", detail: "auto" } },
        ] },
        { role: "assistant", content: "A prior reply." },
        { role: "user", content: "Continue." },
      ],
      maxTokens: 91,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe("test-server-key");
    const payload = JSON.parse(String(init.body));
    expect(payload.systemInstruction.parts[0].text).toBe("Be concise.");
    expect(payload.generationConfig.maxOutputTokens).toBe(91);
    expect(payload.contents[0]).toEqual({ role: "user", parts: [
      { text: "Describe this." },
      { inlineData: { mimeType: "image/png", data: "AAAA" } },
    ] });
    expect(payload.contents[1]).toEqual({ role: "model", parts: [{ text: "A prior reply." }] });
    expect(result.choices[0].message.content).toBe("Hello there.");
    expect(result.choices[0].finish_reason).toBe("STOP");
    expect(result.usage?.total_tokens).toBe(14);
  });

  it("fails clearly when the server-only API key is missing", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(invokeGemini({ messages: [{ role: "user", content: "Hi" }] }))
      .rejects.toThrow("GEMINI_API_KEY is not configured on the server.");
  });

  it("preserves useful upstream errors without putting the key into the request URL", async () => {
    vi.stubEnv("GEMINI_API_KEY", "secret-value");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeResponse({ error: { message: "Model not found" } }, 404)));
    await expect(invokeGemini({ messages: [{ role: "user", content: "Hi" }] }))
      .rejects.toThrow("Gemini API request failed (404): Model not found");
  });

  it("checks model access through metadata without sending a generation request", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-server-key");
    vi.stubEnv("GEMINI_MODEL", "gemini-4-hydrogen");
    const fetchMock = vi.fn().mockResolvedValue(makeResponse({ name: "models/gemini-4-hydrogen", displayName: "Gemini 4 Hydrogen" }));
    vi.stubGlobal("fetch", fetchMock);
    const status = await verifyGeminiModel();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen");
    expect(status).toMatchObject({ provider: "gemini", configured: true, model: "gemini-4-hydrogen", accessible: true });
  });

  it("rejects non-inline attachment URLs instead of fetching arbitrary servers", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-server-key");
    vi.stubGlobal("fetch", vi.fn());
    await expect(invokeGemini({ messages: [{ role: "user", content: [
      { type: "file_url", file_url: { url: "https://example.com/file.pdf", mime_type: "application/pdf" } },
    ] }] })).rejects.toThrow("external file URLs are not fetched by the server");
  });
});
