import { afterEach, describe, expect, it, vi } from "vitest";
import { invokeLLM } from "./llm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
