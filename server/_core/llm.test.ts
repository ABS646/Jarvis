import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../provider-usage", async importOriginal => {
  const actual = await importOriginal<typeof import("../provider-usage")>();
  return {
    ...actual,
    reserveProviderSpend: vi.fn().mockResolvedValue({ id: 1, reservedUsd: 0.05 }),
    settleProviderSpend: vi.fn().mockResolvedValue(undefined),
  };
});

import { invokeLLM } from "./llm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

beforeEach(() => {
  for (const name of [
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "AI_GATEWAY_API_KEY",
    "VERCEL_OIDC_TOKEN",
    "GEMINI_API_KEY",
    "MANUS_API_URL",
    "MANUS_API_KEY",
    "LLM_PROVIDER",
  ]) vi.stubEnv(name, "");
});

describe("OpenRouter provider", () => {
  it("sends chat requests through OpenRouter with the server key and selected model", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-chat");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "openrouter-test-response",
      created: 1,
      model: "deepseek/deepseek-chat",
      choices: [{ index: 0, message: { role: "assistant", content: "Hello from OpenRouter." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 2, completion_tokens: 4, total_tokens: 6, cost: 0.00001 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await invokeLLM({ messages: [{ role: "user", content: "Hello" }] });
    const [url, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String((init as RequestInit).body));

    expect(String(url)).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init as RequestInit).headers).toMatchObject({ authorization: "Bearer openrouter-test-key" });
    expect(body.model).toBe("deepseek/deepseek-chat");
    expect(body.provider.max_price).toEqual({ prompt: 2, completion: 5 });
    expect(body.max_tokens).toBe(1024);
    expect(result.choices[0].message.content).toBe("Hello from OpenRouter.");
  });

  it("preserves image, PDF and video parts in a single multimodal chat request", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-chat");
    const media = [
      { type: "text", text: "Inspect these attachments." },
      { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=", detail: "auto" } },
      { type: "file_url", file_url: { url: "data:application/pdf;base64,aGVsbG8=", mime_type: "application/pdf" } },
      { type: "video_url", video_url: { url: "data:video/mp4;base64,aGVsbG8=" } },
    ];
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "openrouter-multimodal-response",
      created: 1,
      model: "qwen/qwen3.8-omni-flash",
      choices: [{ index: 0, message: { role: "assistant", content: "I inspected the media." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12, cost: 0.00002 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await invokeLLM({
      billingUserId: 7,
      model: "qwen/qwen3.8-omni-flash",
      messages: [{ role: "user", content: media as never }],
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.messages[0].content).toEqual(media);
    expect(body.provider.max_price).toEqual({ prompt: 2, completion: 5 });
  });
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
