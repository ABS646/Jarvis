import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyJarvisTask,
  getBrainAvailability,
  selectJarvisBrain,
} from "./aiRouter";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("J.A.R.V.I.S task-aware brain routing", () => {
  it("keeps ordinary assignments on the economical brain", () => {
    const messages = [{ role: "user", content: "Help me understand this assignment and explain the answer simply." }];
    expect(classifyJarvisTask(messages)).toMatchObject({
      brain: "economy",
      taskType: "general",
    });
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    expect(selectJarvisBrain("auto", messages)).toMatchObject({
      brain: "economy",
      model: "deepseek/deepseek-v3.2",
    });
  });

  it("routes programming and debugging requests to the coding brain", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_CODING", "anthropic/claude-sonnet-4.6");
    const selection = selectJarvisBrain("auto", [
      { role: "user", content: "Debug this TypeScript API endpoint and fix the error." },
    ]);
    expect(selection).toMatchObject({
      brain: "coding",
      taskType: "coding",
      model: "anthropic/claude-sonnet-4.6",
    });
  });

  it("routes research and comparison requests to the orchestrator brain", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ORCHESTRATOR", "openai/gpt-4o");
    const selection = selectJarvisBrain("auto", [
      { role: "user", content: "Research and compare these business models with sources." },
    ]);
    expect(selection).toMatchObject({
      brain: "orchestrator",
      taskType: "research",
      model: "openai/gpt-4o",
    });
  });

  it("routes image attachments to the configured vision-capable orchestrator model", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ORCHESTRATOR", "openai/gpt-4.1-mini");
    const selection = selectJarvisBrain("auto", [{ role: "user", content: [{ type: "text", text: "What is in this picture?" }, { type: "image_url", image_url: { url: "https://example.test/photo.jpg" } }] }]);
    expect(selection).toMatchObject({ brain: "orchestrator", model: "openai/gpt-4.1-mini" });
  });
  it("routes explicit multi-step reasoning to the orchestrator brain", () => {
    expect(classifyJarvisTask([
      { role: "user", content: "Prove this theorem and work through every step." },
    ])).toMatchObject({ brain: "orchestrator", taskType: "reasoning" });
  });

  it("allows an explicit manual override while keeping auto as the default path", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_CODING", "anthropic/claude-sonnet-4.6");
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
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Hello" },
    ]).brain).toBe("legacy");
    expect(getBrainAvailability().openrouter).toBe(false);
  });

  it("does not apply Gateway model IDs when another provider is explicitly active", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("LLM_PROVIDER", "gateway");
    expect(selectJarvisBrain("auto", [
      { role: "user", content: "Debug this Python function." },
    ]).brain).toBe("legacy");
    expect(getBrainAvailability().gateway).toBe(false);
  });

  it("reports configured brain slots without exposing credentials", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-test-key");
    vi.stubEnv("JARVIS_MODEL_ECONOMY", "deepseek/deepseek-v3.2");
    vi.stubEnv("JARVIS_MODEL_CODING", "anthropic/claude-sonnet-4.6");
    vi.stubEnv("JARVIS_MODEL_ORCHESTRATOR", "openai/gpt-4o");
    expect(getBrainAvailability()).toMatchObject({
      economy: true,
      coding: true,
      orchestrator: true,
      gateway: false,
      openrouter: true,
    });
  });
});
