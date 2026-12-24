import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyJarvisTask,
  getBrainAvailability,
  selectJarvisBrain,
} from "./aiRouter";

afterEach(() => {
  vi.unstubAllEnvs();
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

describe("J.A.R.V.I.S task-aware brain routing", () => {
  it("keeps ordinary assignments on the economical brain", () => {
    const messages = [{ role: "user", content: "Help me understand this assignment and explain the answer simply." }];
    expect(classifyJarvisTask(messages)).toMatchObject({
      brain: "economy",
      taskType: "general",
    });
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v4-flash");
    expect(selectJarvisBrain("auto", messages)).toMatchObject({
      brain: "economy",
      model: "deepseek/deepseek-v4-flash",
    });
  });

  it("routes programming and debugging requests to the coding brain", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("JARVIS_MODEL_CODING", "alibaba/qwen3-coder-next");
    const selection = selectJarvisBrain("auto", [
      { role: "user", content: "Debug this TypeScript API endpoint and fix the error." },
    ]);
    expect(selection).toMatchObject({
      brain: "coding",
      taskType: "coding",
      model: "alibaba/qwen3-coder-next",
    });
  });

  it("routes research and comparison requests to the orchestrator brain", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("JARVIS_MODEL_ORCHESTRATOR", "deepseek/deepseek-v4-pro");
    const selection = selectJarvisBrain("auto", [
      { role: "user", content: "Research and compare these business models with sources." },
    ]);
    expect(selection).toMatchObject({
      brain: "orchestrator",
      taskType: "research",
      model: "deepseek/deepseek-v4-pro",
    });
  });

  it("routes explicit multi-step reasoning to the orchestrator brain", () => {
    expect(classifyJarvisTask([
      { role: "user", content: "Prove this theorem and work through every step." },
    ])).toMatchObject({ brain: "orchestrator", taskType: "reasoning" });
  });

  it("allows an explicit manual override while keeping auto as the default path", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("JARVIS_MODEL_CODING", "alibaba/qwen3-coder-next");
    const selection = selectJarvisBrain("coding", [
      { role: "user", content: "Explain a simple school assignment." },
    ]);
    expect(selection).toMatchObject({
      brain: "coding",
      taskType: "general",
      reason: "Selected manually by the operator.",
    });
  });

  it("falls back to the configured legacy provider when no multi-brain provider exists", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Hello" },
    ]).brain).toBe("legacy");
    expect(getBrainAvailability().gateway).toBe(false);
  });

  it("does not apply Gateway model IDs when another provider is explicitly active", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("LLM_PROVIDER", "openai");
    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Debug this Python function." },
    ]).brain).toBe("legacy");
    expect(getBrainAvailability().gateway).toBe(false);
  });

  it("uses a direct model route when direct provider credentials are configured", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("OPENAI_API_KEY", "direct-test-key");
    vi.stubEnv("OPENAI_MODEL", "direct-model");
    const selected = selectJarvisBrain("auto", [
      { role: "user", content: "Explain this ordinary assignment." },
    ]);
    expect(selected).toMatchObject({ brain: "economy", model: "direct-model" });
    expect(getBrainAvailability().gateway).toBe(false);
  });

  it("routes the three OpenRouter brains to DeepSeek, Claude, and OpenAI", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-chat");
    vi.stubEnv("JARVIS_MODEL_CODING", "anthropic/claude-sonnet-4.6");
    vi.stubEnv("JARVIS_MODEL_ORCHESTRATOR", "openai/gpt-4o");

    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Explain this concept simply." },
    ])).toMatchObject({ brain: "economy", model: "deepseek/deepseek-chat" });
    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Debug this TypeScript function." },
    ])).toMatchObject({ brain: "coding", model: "anthropic/claude-sonnet-4.6" });
    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Research and compare these architectures." },
    ])).toMatchObject({ brain: "orchestrator", model: "openai/gpt-4o" });
    expect(getBrainAvailability()).toMatchObject({ economy: true, coding: true, orchestrator: true, openrouter: true });
  });

  it("reports configured brain slots without exposing credentials", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    expect(getBrainAvailability()).toMatchObject({
      economy: true,
      coding: true,
      orchestrator: true,
      gateway: true,
    });
  });
});
