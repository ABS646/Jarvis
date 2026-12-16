import { afterEach, describe, expect, it, vi } from "vitest";
import { invokeLLM } from "./llm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AI Gateway fallback", () => {
  it("uses Gemini when Gateway credits are unavailable", async () => {
    vi.stubEnv("LLM_PROVIDER", "gateway");
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("GEMINI_API_KEY", "gemini-test-key");
    vi.stubEnv("GEMINI_MODEL", "gemini-4-hydrogen");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Payment required" } }), { status: 402 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        responseId: "gemini-fallback-1",
        modelVersion: "gemini-4-hydrogen",
        candidates: [{ content: { parts: [{ text: "Hello from the backup brain." }] }, finishReason: "STOP" }],
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await invokeLLM({ messages: [{ role: "user", content: "Hello" }] });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain("ai-gateway.vercel.sh");
    expect(String(fetchMock.mock.calls[1][0])).toContain("gemini-4-hydrogen:generateContent");
    expect(result.model).toBe("gemini-4-hydrogen");
    expect(result.choices[0].message.content).toBe("Hello from the backup brain.");
  });

  it("prefers a direct provider over the configured Gateway and falls back quickly on billing errors", async () => {
    vi.stubEnv("LLM_PROVIDER", "gateway");
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("OPENAI_API_KEY", "direct-test-key");
    vi.stubEnv("OPENAI_BASE_URL", "https://direct-provider.example/v1");
    vi.stubEnv("OPENAI_MODEL", "direct-model");
    vi.stubEnv("GEMINI_API_KEY", "gemini-test-key");
    vi.stubEnv("GEMINI_MODEL", "gemini-4-hydrogen");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Payment required" } }), { status: 402 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        responseId: "gemini-fallback-direct",
        modelVersion: "gemini-4-hydrogen",
        candidates: [{ content: { parts: [{ text: "Direct provider fallback worked." }] }, finishReason: "STOP" }],
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await invokeLLM({ messages: [{ role: "user", content: "Hello" }] });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://direct-provider.example/v1/chat/completions");
    expect(String(fetchMock.mock.calls[1][0])).toContain("gemini-4-hydrogen:generateContent");
    expect(result.choices[0].message.content).toBe("Direct provider fallback worked.");
  });

  it("does not attempt fallback when Gemini is not configured", async () => {
    vi.stubEnv("LLM_PROVIDER", "gateway");
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 402 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("Vercel AI Gateway has no available credits");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
