import { afterEach, describe, expect, it, vi } from "vitest";
import { getBrainAvailability, selectJarvisBrain } from "./aiRouter";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("J.A.R.V.I.S brain routing", () => {
  it("routes coding requests to the configured coding model through the gateway", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("JARVIS_MODEL_CODING", "anthropic/claude-test");
    const selection = selectJarvisBrain("auto", [{ role: "user", content: "Debug this TypeScript API endpoint" }]);
    expect(selection).toMatchObject({ brain: "coding", model: "anthropic/claude-test" });
  });

  it("routes complex planning requests to the orchestrator model", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    vi.stubEnv("JARVIS_MODEL_ORCHESTRATOR", "openai/gpt-test");
    const selection = selectJarvisBrain("auto", [{ role: "user", content: "Compare architectures and design a system" }]);
    expect(selection).toMatchObject({ brain: "orchestrator", model: "openai/gpt-test" });
  });

  it("keeps legacy provider fallback when no dedicated brain is configured", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(selectJarvisBrain("auto", [{ role: "user", content: "Hello" }]).brain).toBe("legacy");
    expect(getBrainAvailability().gateway).toBe(false);
  });

  it("reports all configured gateway brain slots without exposing credentials", () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-test-key");
    expect(getBrainAvailability()).toMatchObject({ economy: true, coding: true, orchestrator: true, gateway: true });
  });
});
