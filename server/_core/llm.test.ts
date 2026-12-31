import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  reserveMock,
  settleMock,
  reserveCustomerMock,
  rejectCustomerMock,
  settleCustomerMock,
  ownerMock,
} = vi.hoisted(() => ({
  reserveMock: vi.fn(),
  settleMock: vi.fn(),
  reserveCustomerMock: vi.fn(),
  rejectCustomerMock: vi.fn(),
  settleCustomerMock: vi.fn(),
  ownerMock: vi.fn(),
}));

vi.mock("../provider-usage", () => ({
  MAX_PROVIDER_OUTPUT_TOKENS: 2048,
  MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION: 2,
  MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION: 5,
  MAX_PROVIDER_IMAGE_PRICE_USD: 0.01,
  estimateMaximumRequestCost: (bytes: number, tokens: number, images = 0) =>
    Math.ceil((bytes * 2 + tokens * 5) / 1_000_000 * 1_000_000) / 1_000_000 + images * 0.01,
  reserveProviderSpend: reserveMock,
  reserveCustomerCreditsForUsage: reserveCustomerMock,
  rejectCustomerCreditsForUsage: rejectCustomerMock,
  settleCustomerCreditsForUsage: settleCustomerMock,
  settleProviderSpend: settleMock,
}));
vi.mock("../db", () => ({ isConfiguredPlatformOwner: ownerMock }));

import { invokeLLM, streamLLM } from "./llm";

beforeEach(() => {
  vi.stubEnv("BILLING_USD_NGN_RATE", "1500");
  ownerMock.mockResolvedValue(false);
  reserveCustomerMock.mockResolvedValue(undefined);
  rejectCustomerMock.mockResolvedValue(undefined);
  settleCustomerMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("OpenRouter-only AI routing and customer billing", () => {
  it("does not fall back to Gemini or another provider when OpenRouter rejects a request", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("GEMINI_API_KEY", "legacy-gemini-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 41, reservedUsd: 0.02 });
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 402 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ billingUserId: 4, messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("OpenRouter has insufficient credits");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("openrouter.ai/api/v1/chat/completions");
  });

  it("reserves maximum customer credits before a chat call and settles against OpenRouter's reported cost", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 42, reservedUsd: 0.02 });
    settleMock.mockResolvedValue(undefined);
    const payload = { id: "resp-1", created: 1, model: "deepseek/deepseek-v3.2", choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.003 } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await invokeLLM({ billingUserId: 7, messages: [{ role: "user", content: "Hello" }] });

    expect(reserveMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, model: "deepseek/deepseek-v3.2", outputTokens: 2048,
      reservedCredits: expect.any(Number), billingFxRate: 1500,
    }));
    expect(reserveCustomerMock).toHaveBeenCalledWith(42, 7, expect.any(Number));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sentPayload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sentPayload.provider.max_price).toEqual({ prompt: 2, completion: 5, image: 0.01, request: 0 });
    expect(settleCustomerMock).toHaveBeenCalledWith(42, 0.003);
    expect(settleMock).toHaveBeenCalledWith(42, 0.003, "succeeded", 15);
  });

  it("reserves image-price headroom for multimodal requests", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 44, reservedUsd: 0.03 });
    const payload = { id: "resp-image", created: 1, model: "deepseek/deepseek-v3.2", choices: [{ index: 0, message: { role: "assistant", content: "Image received" }, finish_reason: "stop" }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })));

    await invokeLLM({ billingUserId: 9, messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.com/image.png" } }] }] });

    expect(reserveMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 9, imageCount: 1 }));
    expect(reserveCustomerMock).toHaveBeenCalledWith(44, 9, expect.any(Number));
  });

  it("blocks a customer request before OpenRouter when the wallet cannot reserve maximum cost", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 55, reservedUsd: 0.02 });
    reserveCustomerMock.mockRejectedValue(new Error("Insufficient credits"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ billingUserId: 12, messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("Insufficient credits");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rejectCustomerMock).toHaveBeenCalledWith(55);
    expect(settleMock).toHaveBeenCalledWith(55, 0, "failed");
  });

  it("keeps the configured owner exempt from customer-wallet deductions", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    ownerMock.mockResolvedValue(true);
    reserveMock.mockResolvedValue({ id: 56, reservedUsd: 0.02 });
    const payload = { id: "owner-resp", created: 1, model: "deepseek/deepseek-v3.2", choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0.001 } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })));

    await invokeLLM({ billingUserId: 1, messages: [{ role: "user", content: "Hello" }] });

    expect(reserveCustomerMock).not.toHaveBeenCalled();
    expect(settleCustomerMock).not.toHaveBeenCalled();
    expect(settleMock).toHaveBeenCalledWith(56, 0.001, "succeeded", 2);
  });

  it("refunds customer reservation when OpenRouter rejects the provider request", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 43, reservedUsd: 0.02 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 402 })));

    await expect(invokeLLM({ billingUserId: 8, messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("OpenRouter has insufficient credits");
    expect(settleCustomerMock).toHaveBeenCalledWith(43, 0);
    expect(settleMock).toHaveBeenCalledWith(43, 0, "failed", 0);
  });

  it("settles streamed customer usage using OpenRouter's reported cost", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    reserveMock.mockResolvedValue({ id: 57, reservedUsd: 0.02 });
    const streamBody = [
      'data: {"choices":[{"delta":{"content":"Hello"}}]}',
      'data: {"choices":[],"usage":{"cost":0.002,"total_tokens":4}}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(streamBody, { status: 200, headers: { "content-type": "text/event-stream" } })));

    const events = [];
    for await (const event of streamLLM({ billingUserId: 13, messages: [{ role: "user", content: "Hello" }] })) events.push(event);

    expect(events.some(event => event.type === "complete")).toBe(true);
    expect(settleCustomerMock).toHaveBeenCalledWith(57, 0.002);
    expect(settleMock).toHaveBeenCalledWith(57, 0.002, "succeeded", 4);
  });

  it("fails closed when the customer FX rate is missing", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    vi.stubEnv("BILLING_USD_NGN_RATE", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ billingUserId: 14, messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow(/BILLING_USD_NGN_RATE/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects legacy provider overrides instead of silently routing elsewhere", async () => {
    vi.stubEnv("LLM_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_API_KEY", "legacy-gemini-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({ billingUserId: 16, messages: [{ role: "user", content: "Hello" }] }))
      .rejects.toThrow("LLM_PROVIDER must be set to openrouter");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("blocks unpriced customer file and video inputs before OpenRouter", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(invokeLLM({
      billingUserId: 15,
      messages: [{ role: "user", content: [{ type: "video_url", video_url: { url: "https://example.com/video.mp4" } }] }],
    })).rejects.toThrow(/not yet priced within the provider spending ceiling/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reserveMock).not.toHaveBeenCalled();
  });

});
