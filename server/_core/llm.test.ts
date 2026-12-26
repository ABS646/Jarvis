import { afterEach, describe, expect, it, vi } from "vitest";
const { reserveMock, settleMock } = vi.hoisted(() => ({ reserveMock: vi.fn(), settleMock: vi.fn() }));
vi.mock("../provider-usage", () => ({
  MAX_PROVIDER_OUTPUT_TOKENS: 2048,
  MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION: 2,
  MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION: 5,
  MAX_PROVIDER_IMAGE_PRICE_USD: 0.01,
  reserveProviderSpend: reserveMock,
  settleProviderSpend: settleMock,
}));
import { invokeLLM } from "./llm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("OpenRouter-only AI routing", () => {
  it("does not fall back to Gemini or another provider when OpenRouter credits are unavailable", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("GEMINI_API_KEY", "legacy-gemini-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 402 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("OpenRouter has insufficient credits");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("openrouter.ai/api/v1/chat/completions");
  });


  it("reserves and settles shared budget for a billable chat request without retrying the POST", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 42, reservedUsd: 0.02 });
    settleMock.mockResolvedValue(undefined);
    const payload = { id: "resp-1", created: 1, model: "deepseek/deepseek-v3.2", choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.003 } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await invokeLLM({ billingUserId: 7, messages: [{ role: "user", content: "Hello" }] });
    expect(reserveMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 7, model: "deepseek/deepseek-v3.2", outputTokens: 2048 }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sentPayload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sentPayload.provider.max_price).toEqual({ prompt: 2, completion: 5, image: 0.01, request: 0 });
    expect(sentPayload.provider.sort).toBe("price");
    expect(settleMock).toHaveBeenCalledWith(42, 0.003, "succeeded", 15);
  });

  it("reserves image-price headroom for multimodal requests", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 44, reservedUsd: 0.03 });
    settleMock.mockResolvedValue(undefined);
    const payload = { id: "resp-image", created: 1, model: "deepseek/deepseek-v3.2", choices: [{ index: 0, message: { role: "assistant", content: "Image received" }, finish_reason: "stop" }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })));
    await invokeLLM({ billingUserId: 9, messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.com/image.png" } }] }] });
    expect(reserveMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 9, imageCount: 1 }));
  });

  it("releases a reservation when OpenRouter rejects a request", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 43, reservedUsd: 0.02 });
    settleMock.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 402 })));
    await expect(invokeLLM({ billingUserId: 8, messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("OpenRouter has insufficient credits");
    expect(settleMock).toHaveBeenCalledWith(43, 0, "failed");
  });

  it("rejects legacy provider overrides instead of silently routing elsewhere", async () => {
    vi.stubEnv("LLM_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_API_KEY", "legacy-gemini-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("LLM_PROVIDER must be set to openrouter");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
