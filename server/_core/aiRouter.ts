import { ENV } from "./env";

export type JarvisBrain = "auto" | "economy" | "coding" | "orchestrator";
export type SelectedBrain = Exclude<JarvisBrain, "auto">;
export type BrainSelection = { brain: SelectedBrain | "legacy"; model?: string; reason: string };

const brainModels: Record<SelectedBrain, () => string> = {
  economy: () => ENV.jarvisEconomyModel,
  coding: () => ENV.jarvisCodingModel,
  orchestrator: () => ENV.jarvisOrchestratorModel,
};

function inferBrain(messages: Array<{ role: string; content: unknown }>): SelectedBrain {
  const latest = [...messages].reverse().find(message => message.role === "user");
  const content = typeof latest?.content === "string"
    ? latest.content.toLowerCase()
    : JSON.stringify(latest?.content ?? "").toLowerCase();
  if (/\b(code|coding|debug|typescript|javascript|python|sql|git|github|repository|bug|compile|refactor|api endpoint)\b/.test(content)) return "coding";
  if (/\b(plan|strategy|architecture|compare|research|analy[sz]e|design a system|business model|complex|reason)\b/.test(content)) return "orchestrator";
  return "economy";
}

export function selectJarvisBrain(requested: JarvisBrain, messages: Array<{ role: string; content: unknown }>): BrainSelection {
  if (!ENV.aiGatewayApiKey && !ENV.geminiApiKey) {
    return requested === "auto"
      ? { brain: "legacy", reason: "No dedicated multi-brain provider is configured; using the configured J.A.R.V.I.S provider." }
      : { brain: requested, reason: "The requested brain will use the configured provider model." };
  }
  const selected = requested === "auto" ? inferBrain(messages) : requested;
  const model = brainModels[selected]();
  if (model) return { brain: selected, model, reason: requested === "auto" ? "Selected automatically from the task type." : "Selected manually by the operator." };
  if (requested !== "auto") throw new Error(`The ${selected} brain has no model configured on the server.`);
  return { brain: "legacy", reason: "Using the configured provider until a brain model is available." };
}

export function getBrainAvailability() {
  const providerConfigured = Boolean(ENV.aiGatewayApiKey || ENV.geminiApiKey);
  return {
    economy: Boolean(providerConfigured && ENV.jarvisEconomyModel),
    coding: Boolean(providerConfigured && ENV.jarvisCodingModel),
    orchestrator: Boolean(providerConfigured && ENV.jarvisOrchestratorModel),
    gateway: providerConfigured,
  };
}
