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
  const content = typeof latest?.content === "string" ? latest.content.toLowerCase() : JSON.stringify(latest?.content ?? "").toLowerCase();
  if (/\b(code|coding|debug|typescript|javascript|python|sql|git|github|repository|bug|compile|refactor|api endpoint)\b/.test(content)) return "coding";
  if (/\b(plan|strategy|architecture|compare|research|analy[sz]e|design a system|business model|complex|reason)\b/.test(content)) return "orchestrator";
  return "economy";
}

export function selectJarvisBrain(requested: JarvisBrain, messages: Array<{ role: string; content: unknown }>): BrainSelection {
  if (!ENV.aiGatewayApiKey) {
    if (requested !== "auto") throw new Error("The three-brain gateway is not activated yet. The existing provider remains available in AUTO mode.");
    return { brain: "legacy", reason: "The unified AI Gateway key is not configured; preserving the existing provider." };
  }
  const selected = requested === "auto" ? inferBrain(messages) : requested;
  const model = brainModels[selected]();
  if (model) return { brain: selected, model, reason: requested === "auto" ? "Selected automatically from the task type." : "Selected manually by the operator." };
  if (requested !== "auto") throw new Error("The " + selected + " brain is not configured yet. Add its exact model ID in the server environment.");
  const available = (["economy", "coding", "orchestrator"] as const).find(key => Boolean(brainModels[key]()));
  if (available) return { brain: available, model: brainModels[available](), reason: "Used the first configured brain while AUTO routing is being completed." };
  return { brain: "legacy", reason: "Using the existing configured provider until the three-brain gateway is enabled." };
}

export function getBrainAvailability() {
  return { economy: Boolean(ENV.aiGatewayApiKey && ENV.jarvisEconomyModel), coding: Boolean(ENV.aiGatewayApiKey && ENV.jarvisCodingModel), orchestrator: Boolean(ENV.aiGatewayApiKey && ENV.jarvisOrchestratorModel), gateway: Boolean(ENV.aiGatewayApiKey) };
}
