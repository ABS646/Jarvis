import { ENV } from "./env";

export type JarvisBrain = "auto" | "economy" | "coding" | "orchestrator";
export type SelectedBrain = Exclude<JarvisBrain, "auto">;
export type JarvisTaskType = "general" | "coding" | "research" | "reasoning";
export type BrainSelection = {
  brain: SelectedBrain | "legacy";
  model?: string;
  taskType: JarvisTaskType;
  reason: string;
};

type TaskClassification = {
  brain: SelectedBrain;
  taskType: JarvisTaskType;
  reason: string;
};

const brainModels: Record<SelectedBrain, () => string> = {
  economy: () => ENV.jarvisEconomyModel,
  coding: () => ENV.jarvisCodingModel,
  orchestrator: () => ENV.jarvisOrchestratorModel,
};

/**
 * Classify the latest user instruction. Ordinary questions, school assignments,
 * explanations and writing stay on the economical brain. Specialist models are
 * reserved for clear coding or research/reasoning signals.
 */
export function classifyJarvisTask(
  messages: Array<{ role: string; content: unknown }>
): TaskClassification {
  const latest = [...messages].reverse().find(message => message.role === "user");
  const hasImageAttachment = messages.some(message => message.role === "user" && Array.isArray(message.content)
    && message.content.some(part => Boolean(part && typeof part === "object" && "type" in part && part.type === "image_url")));
  if (hasImageAttachment) {
    return { brain: "orchestrator", taskType: "research", reason: "An image attachment requires a vision-capable model." };
  }
  const content = (typeof latest?.content === "string"
    ? latest.content
    : JSON.stringify(latest?.content ?? "")
  ).toLowerCase();

  const codingPattern = /\b(code|coding|debug|typescript|javascript|python|java|sql|git|github|repository|bug|compile|refactor|api endpoint|function|class|component|stack trace|error log|terminal|npm|pnpm|react|node\.js|database query|html|css)\b/;
  if (codingPattern.test(content)) {
    return {
      brain: "coding",
      taskType: "coding",
      reason: "A programming or software-development task was detected.",
    };
  }

  const researchPattern = /\b(research|sources|citations?|fact[- ]check|compare|comparison|evaluate|analysis|analy[sz]e|architecture|strategy|business model|system design|trade[- ]offs?|pros and cons|long[- ]term plan)\b/;
  if (researchPattern.test(content)) {
    return {
      brain: "orchestrator",
      taskType: "research",
      reason: "The request needs research, comparison, or structured analysis.",
    };
  }

  const reasoningPattern = /\b(prove|proof|derive|optimi[sz]e|multi[- ]step reasoning|complex reasoning|work through every step|formal reasoning)\b/;
  if (reasoningPattern.test(content)) {
    return {
      brain: "orchestrator",
      taskType: "reasoning",
      reason: "The request needs deeper, multi-step reasoning.",
    };
  }

  return {
    brain: "economy",
    taskType: "general",
    reason: "A general request or ordinary assignment was detected; using the economical brain.",
  };
}

export function selectJarvisBrain(
  requested: JarvisBrain,
  messages: Array<{ role: string; content: unknown }>
): BrainSelection {
  const classification = classifyJarvisTask(messages);
  const configuredProvider = ENV.llmProvider;
  const providerConfigured = configuredProvider
    ? configuredProvider === "openrouter" && Boolean(ENV.openRouterApiKey)
    : Boolean(ENV.openRouterApiKey);

  if (!providerConfigured) {
    return requested === "auto"
      ? {
          brain: "legacy",
          taskType: classification.taskType,
          reason: "No dedicated multi-brain provider is configured; using the configured J.A.R.V.I.S provider.",
        }
      : {
          brain: requested,
          taskType: classification.taskType,
          reason: "The requested brain will use the configured provider model.",
        };
  }

  const selected = requested === "auto" ? classification.brain : requested;
  const model = brainModels[selected]();

  if (model) {
    return {
      brain: selected,
      model,
      taskType: classification.taskType,
      reason: requested === "auto"
        ? classification.reason
        : "Selected manually by the operator.",
    };
  }

  if (requested !== "auto") {
    throw new Error(`The ${selected} brain has no model configured on the server.`);
  }

  throw new Error(`No OpenRouter model is configured for the ${selected} brain.`);
}

export function getBrainAvailability() {
  const configuredProvider = ENV.llmProvider;
  const providerConfigured = configuredProvider
    ? configuredProvider === "openrouter" && Boolean(ENV.openRouterApiKey)
    : Boolean(ENV.openRouterApiKey);

  return {
    economy: Boolean(providerConfigured && ENV.jarvisEconomyModel),
    coding: Boolean(providerConfigured && ENV.jarvisCodingModel),
    orchestrator: Boolean(providerConfigured && ENV.jarvisOrchestratorModel),
    gateway: false,
    openrouter: providerConfigured,
  };
}
