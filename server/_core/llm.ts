import { ENV } from "./env";
import { invokeGemini, verifyGeminiModel } from "./gemini";
import { MAX_COMPLETION_PRICE_USD_PER_MILLION, MAX_PROVIDER_OUTPUT_TOKENS, MAX_PROMPT_PRICE_USD_PER_MILLION, reserveProviderSpend, settleProviderSpend } from "../provider-usage";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: string;
  };
};

export type VideoContent = {
  type: "video_url";
  video_url: { url: string };
};

export type MessageContent = string | TextContent | ImageContent | FileContent | VideoContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice =
  | ToolChoicePrimitive
  | ToolChoiceByName
  | ToolChoiceExplicit;

export type InvokeParams = {
  messages: Message[];
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  model?: string;
  billingUserId?: number;
  thinking?: Record<string, unknown>;
  reasoning?: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: Role;
      content: string | Array<TextContent | ImageContent | FileContent | VideoContent>;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost?: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

const ensureArray = (
  value: MessageContent | MessageContent[]
): MessageContent[] => (Array.isArray(value) ? value : [value]);

const normalizeContentPart = (
  part: MessageContent
): TextContent | ImageContent | FileContent | VideoContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  if (part.type === "video_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id, tool_calls } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map(part => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility
  if (contentParts.length === 1 && contentParts[0].type === "text") {
    return {
      role,
      name,
      content: contentParts[0].text,
      ...(tool_calls ? { tool_calls } : {}),
    };
  }

  return {
    role,
    name,
    content: contentParts,
    ...(tool_calls ? { tool_calls } : {}),
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error(
        "tool_choice 'required' was provided but no tools were configured"
      );
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly"
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

const platformApiBase = () => {
  if (!ENV.forgeApiUrl.trim()) throw new Error("MANUS_API_URL is not configured");
  return ENV.forgeApiUrl.replace(/\/$/, "");
};
const hasManusProvider = () => Boolean(ENV.forgeApiUrl.trim() && ENV.forgeApiKey);
const hasManusConfigHint = () => Boolean(ENV.forgeApiKey || ENV.forgeApiUrl.trim());
const hasGatewayProvider = () => Boolean(ENV.vercelOidcToken || ENV.aiGatewayApiKey);
const hasOpenAiProvider = () => Boolean(ENV.openAiApiKey.trim());
const hasOpenRouterProvider = () => Boolean(ENV.openRouterApiKey.trim());

type Provider = "openrouter" | "gemini" | "gateway" | "manus" | "openai" | "unconfigured";
const resolveProvider = (): Provider => {
  const configured = ENV.llmProvider;
  if (configured && !["openrouter", "gemini", "gateway", "manus", "openai"].includes(configured)) {
    throw new Error("LLM_PROVIDER must be one of: openrouter, gemini, gateway, manus, openai.");
  }
  // OpenRouter is the unified provider for J.A.R.V.I.S model brains.
  if (hasOpenRouterProvider()) return "openrouter";
  if (hasOpenAiProvider()) return "openai";
  // Preserve an explicit Gemini/Gateway choice when its credentials exist.
  if (configured === "gateway" && hasGatewayProvider()) return "gateway";
  if (configured === "gemini" && ENV.geminiApiKey.trim()) return "gemini";
  if (configured === "manus" && hasManusProvider()) return "manus";
  if (configured === "openai") return ENV.geminiApiKey.trim() ? "gemini" : "unconfigured";
  if (ENV.geminiApiKey.trim()) return "gemini";
  if (hasGatewayProvider()) return "gateway";
  if (hasManusProvider()) return "manus";
  return "unconfigured";
};
const resolveApiUrl = (provider = resolveProvider()) => provider === "manus"
  ? `${platformApiBase()}/v1/chat/completions`
  : provider === "gateway"
    ? "https://ai-gateway.vercel.sh/v1/chat/completions"
    : provider === "openrouter"
      ? "https://openrouter.ai/api/v1/chat/completions"
      : `${ENV.openAiBaseUrl}/chat/completions`;
const resolveModelsUrl = (provider = resolveProvider()) => provider === "manus"
  ? `${platformApiBase()}/v1/models`
  : provider === "gateway"
    ? "https://ai-gateway.vercel.sh/v1/models"
    : provider === "openrouter"
      ? "https://openrouter.ai/api/v1/models"
      : `${ENV.openAiBaseUrl}/models`;
const resolveAuthKey = (provider = resolveProvider()) => provider === "openrouter"
  ? ENV.openRouterApiKey
  : provider === "gemini"
  ? ENV.geminiApiKey
  : provider === "gateway"
    ? (ENV.vercelOidcToken || ENV.aiGatewayApiKey)
    : provider === "manus"
      ? ENV.forgeApiKey
      : ENV.openAiApiKey;

const assertApiKey = (provider = resolveProvider()) => {
  if (provider === "openrouter" && !hasOpenRouterProvider()) throw new Error("OPENROUTER_API_KEY is not configured on the server.");
  if (provider === "gemini" && !ENV.geminiApiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  if (provider === "gateway" && !hasGatewayProvider()) throw new Error("AI Gateway authentication is unavailable. Configure Vercel OIDC or AI_GATEWAY_API_KEY.");
  if (provider === "manus" && !hasManusProvider()) throw new Error("MANUS_API_URL and MANUS_API_KEY must both be configured.");
  if (provider === "openai" && !hasOpenAiProvider()) throw new Error("OPENAI_API_KEY is not configured.");
  if (provider === "unconfigured" && hasManusConfigHint() && !ENV.forgeApiUrl.trim()) throw new Error("MANUS_API_URL is not configured");
  if (provider === "unconfigured" && hasManusConfigHint() && !ENV.forgeApiKey) throw new Error("MANUS_API_KEY is not configured");
  if (provider === "unconfigured") throw new Error("No AI provider is configured. Set OPENROUTER_API_KEY or configure a supported legacy provider.");
};

const normalizeResponseFormat = ({
  responseFormat,
  response_format,
  outputSchema,
  output_schema,
}: {
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
}):
  | { type: "json_schema"; json_schema: JsonSchema }
  | { type: "text" }
  | { type: "json_object" }
  | undefined => {
  const explicitFormat = responseFormat || response_format;
  if (explicitFormat) {
    if (
      explicitFormat.type === "json_schema" &&
      !explicitFormat.json_schema?.schema
    ) {
      throw new Error(
        "responseFormat json_schema requires a defined schema object"
      );
    }
    return explicitFormat;
  }

  const schema = outputSchema || output_schema;
  if (!schema) return undefined;

  if (!schema.name || !schema.schema) {
    throw new Error("outputSchema requires both name and schema");
  }

  return {
    type: "json_schema",
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
    },
  };
};

const RETRY_MAX_RETRIES = 1;
const RETRY_BASE_DELAY_MS = 250;
const RETRY_MAX_DELAY_MS = 750;
const PROVIDER_DEADLINE_MS = 12_000;

type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

const sleep = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
};

// Equal-jitter exponential backoff. The cap/2 floor guarantees a minimum
// delay so a misbehaving caller loop slows down instead of hammering the
// upstream while it keeps returning errors.
const computeBackoffDelay = (
  attempt: number,
  retryAfterMs?: number
): number => {
  const cap = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
  const jittered = cap / 2 + Math.random() * (cap / 2);
  return Math.min(Math.max(jittered, retryAfterMs ?? 0), RETRY_MAX_DELAY_MS);
};

// Retry transient network/429/5xx failures only, within Vercel's function budget.
const fetchWithBackoff = async (
  url: string,
  init: FetchInit
): Promise<Response> => {
  let lastError: unknown;
  const deadline = Date.now() + PROVIDER_DEADLINE_MS;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_DEADLINE_MS);

  try {
    for (let attempt = 0; attempt <= RETRY_MAX_RETRIES; attempt++) {
      if (Date.now() >= deadline) throw new Error("LLM request timed out after 50 seconds.");
      try {
        const response = await fetch(url, { ...init, signal: controller.signal });
        const transient = response.status === 429 || response.status >= 500;
        if (response.ok || !transient || attempt === RETRY_MAX_RETRIES) return response;

        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
        try { await response.body?.cancel(); } catch { /* Body already settled. */ }
        console.warn(`LLM request retry ${attempt + 1}/${RETRY_MAX_RETRIES} after status ${response.status}`);
        await sleep(Math.min(computeBackoffDelay(attempt, retryAfterMs), Math.max(0, deadline - Date.now())));
      } catch (error) {
        lastError = error;
        if (controller.signal.aborted || attempt === RETRY_MAX_RETRIES) {
          if (controller.signal.aborted) throw new Error("LLM request timed out after 50 seconds.");
          throw error;
        }
        console.warn(`LLM request retry ${attempt + 1}/${RETRY_MAX_RETRIES} after network error`);
        await sleep(Math.min(computeBackoffDelay(attempt), Math.max(0, deadline - Date.now())));
      }
    }
  } finally {
    clearTimeout(timeout);
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("LLM request failed after exhausting retries");
};

async function fallbackToOpenAI(params: InvokeParams, previousFailure: string): Promise<InvokeResult> {
  if (!ENV.openAiApiKey.trim()) throw new Error(previousFailure);
  let gatewayHost = "";
  try { gatewayHost = new URL(ENV.openAiBaseUrl).hostname; } catch { /* Invalid URL is rejected below by fetch. */ }
  if (gatewayHost === "ai-gateway.vercel.sh") throw new Error(previousFailure);

  console.warn("[LLM] Gemini fallback unavailable; attempting the separately configured OpenAI-compatible provider.");
  const payload: Record<string, unknown> = {
    model: ENV.openAiModel,
    messages: params.messages.map(normalizeMessage),
  };
  if (params.tools?.length) payload.tools = params.tools;
  const toolChoice = normalizeToolChoice(params.toolChoice || params.tool_choice, params.tools);
  if (toolChoice) payload.tool_choice = toolChoice;
  const maxTokens = params.max_tokens ?? params.maxTokens;
  if (typeof maxTokens === "number") payload.max_tokens = maxTokens;
  const responseFormat = normalizeResponseFormat({
    responseFormat: params.responseFormat,
    response_format: params.response_format,
    outputSchema: params.outputSchema,
    output_schema: params.output_schema,
  });
  if (responseFormat) payload.response_format = responseFormat;

  const response = await fetchWithBackoff(`${ENV.openAiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ENV.openAiApiKey}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    try { await response.body?.cancel(); } catch { /* Ignore settled response body. */ }
    throw new Error(previousFailure + " The secondary text provider also failed (HTTP " + response.status + ").");
  }
  return (await response.json()) as InvokeResult;
}

async function fallbackToGemini(params: InvokeParams, gatewayFailure: string): Promise<InvokeResult> {
  let geminiFailure = gatewayFailure;
  if (ENV.geminiApiKey.trim()) {
    console.warn("[LLM] Vercel AI Gateway unavailable; attempting configured Gemini fallback.");
    try {
      // Gateway brain IDs are not Gemini model IDs; use the configured Gemini model.
      return await invokeGemini({ ...params, model: ENV.geminiModel });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown Gemini error";
      geminiFailure += " Gemini fallback also failed: " + detail;
    }
  }
  try {
    return await fallbackToOpenAI(params, geminiFailure);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown secondary-provider error";
    throw new Error(geminiFailure + " Secondary provider fallback also failed: " + detail);
  }
}
export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  const provider = resolveProvider();
  assertApiKey(provider);
  let spendReservation: Awaited<ReturnType<typeof reserveProviderSpend>> | null = null;
  if (provider === "gemini") {
    try {
      return await invokeGemini(params);
    } catch (error) {
      if (!hasOpenAiProvider()) throw error;
      const detail = error instanceof Error ? error.message : "Gemini request failed.";
      console.warn("[LLM] Direct Gemini request failed; trying the separately configured OpenAI-compatible provider.");
      return fallbackToOpenAI(params, "Gemini primary request failed: " + detail);
    }
  }

  const {
    messages,
    tools,
    toolChoice,
    tool_choice,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
    model,
    thinking,
    reasoning,
    maxTokens,
    max_tokens,
  } = params;

  const payload: Record<string, unknown> = {
    messages: messages.map(normalizeMessage),
  };

  if (provider !== "manus") {
    payload.model = model ?? (provider === "gateway" || provider === "openrouter" ? ENV.jarvisEconomyModel : ENV.openAiModel);
  }
  if (provider === "gateway") {
    const defaultFallbacks = model?.includes("qwen3-coder")
      ? ["deepseek/deepseek-v3.2", "google/gemini-2.5-flash"]
      : model?.includes("deepseek-v4-pro")
        ? ["deepseek/deepseek-r1", "google/gemini-2.5-flash"]
        : ["deepseek/deepseek-v3.2", "alibaba/qwen-3-14b", "google/gemini-2.5-flash"];
    const fallbacks = [...ENV.jarvisFallbackModels, ...defaultFallbacks]
      .filter((candidate, index, all) => candidate && candidate !== (model ?? ENV.jarvisEconomyModel) && all.indexOf(candidate) === index);
    if (fallbacks.length) payload.models = fallbacks;
  }
  if (model) payload.model = model;

  if (tools && tools.length > 0) {
    payload.tools = tools;
  }

  const normalizedToolChoice = normalizeToolChoice(
    toolChoice || tool_choice,
    tools
  );
  if (normalizedToolChoice) {
    payload.tool_choice = normalizedToolChoice;
  }

  const resolvedMaxTokens = max_tokens ?? maxTokens;
  if (typeof resolvedMaxTokens === "number") {
    payload.max_tokens = resolvedMaxTokens;
  }

  if (thinking) {
    payload.thinking = thinking;
  }
  if (reasoning) {
    payload.reasoning = reasoning;
  }

  const normalizedResponseFormat = normalizeResponseFormat({
    responseFormat,
    response_format,
    outputSchema,
    output_schema,
  });

  if (normalizedResponseFormat) {
    payload.response_format = normalizedResponseFormat;
  }
  if (provider === "openrouter") {
    const hasUnsupportedMedia = messages.some(message =>
      ensureArray(message.content).some(part =>
        typeof part !== "string" && part.type === "file_url" &&
        part.file_url.mime_type !== "application/pdf"
      )
    );
    if (hasUnsupportedMedia) {
      throw new Error("This chat currently supports image, PDF and video attachments. Audio files are transcribed before chat; no unsupported media was sent.");
    }
    const requestedOutput = max_tokens ?? maxTokens ?? MAX_PROVIDER_OUTPUT_TOKENS;
    const safeOutputTokens = Math.min(Math.max(1, Math.floor(requestedOutput)), MAX_PROVIDER_OUTPUT_TOKENS);
    payload.max_tokens = safeOutputTokens;
    payload.provider = {
      max_price: {
        prompt: MAX_PROMPT_PRICE_USD_PER_MILLION,
        completion: MAX_COMPLETION_PRICE_USD_PER_MILLION,
      },
    };
    payload.usage = { include: true };
    const inputBytes = new TextEncoder().encode(JSON.stringify(payload.messages)).length;
    spendReservation = await reserveProviderSpend({
      userId: params.billingUserId ?? null,
      model: String(payload.model ?? ENV.jarvisEconomyModel),
      inputBytes,
      outputTokens: safeOutputTokens,
    });
  }

  let response: Response;
  try {
    response = await fetchWithBackoff(resolveApiUrl(provider), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${resolveAuthKey(provider)}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    if (spendReservation) await settleProviderSpend(spendReservation.id, 0, "failed");
    const detail = error instanceof Error ? error.message : "Provider network request failed.";
    if (provider === "gateway" && ENV.geminiApiKey.trim()) {
      return fallbackToGemini(params, "Vercel AI Gateway could not complete the request: " + detail);
    }
    if (provider === "openai" && ENV.geminiApiKey.trim()) {
      console.warn("[LLM] Direct provider request failed; trying Gemini.");
      try { return await invokeGemini({ ...params, model: ENV.geminiModel }); }
      catch (fallbackError) {
        const fallbackDetail = fallbackError instanceof Error ? fallbackError.message : "Gemini fallback failed.";
        throw new Error("Primary provider failed: " + detail + " Gemini fallback failed: " + fallbackDetail);
      }
    }
    throw error;
  }

  if (!response.ok) {
    const status = response.status;
    const providerLabel = provider === "openrouter" ? "OpenRouter" : provider === "gateway" ? "Vercel AI Gateway" : provider === "openai" ? "OpenAI-compatible provider" : "AI provider";
    const message = status === 401 || status === 403
      ? `${providerLabel} rejected its server key.`
      : status === 402 ? `${providerLabel} has no available credits for this request.`
      : status === 404 ? `The selected ${providerLabel} model was not found.`
      : status === 429 ? `${providerLabel} rate-limited the request or its credits are exhausted.`
      : status >= 500 ? `${providerLabel} is temporarily unavailable.`
      : `${providerLabel} returned HTTP ${status}.`;
    if (provider === "gateway" && ENV.geminiApiKey.trim()) {
      try { await response.body?.cancel(); } catch { /* Ignore a settled response body. */ }
      return fallbackToGemini(params, message);
    }
    if (provider === "openai" && ENV.geminiApiKey.trim()) {
      try { await response.body?.cancel(); } catch { /* Ignore a settled response body. */ }
      console.warn("[LLM] Direct provider returned HTTP " + status + "; trying Gemini.");
      try { return await invokeGemini({ ...params, model: ENV.geminiModel }); }
      catch (fallbackError) {
        const fallbackDetail = fallbackError instanceof Error ? fallbackError.message : "Gemini fallback failed.";
        throw new Error("Primary provider returned HTTP " + status + ". Gemini fallback failed: " + fallbackDetail);
      }
    }
    try { await response.body?.cancel(); } catch { /* Ignore a settled response body. */ }
    if (spendReservation) await settleProviderSpend(spendReservation.id, 0, "failed");
    throw new Error(message);
  }

  let result: InvokeResult;
  try {
    result = (await response.json()) as InvokeResult;
  } catch {
    if (spendReservation) await settleProviderSpend(spendReservation.id, 0, "failed");
    if (provider === "gateway" && ENV.geminiApiKey.trim()) {
      return fallbackToGemini(params, "Vercel AI Gateway returned an invalid response.");
    }
    if (provider === "openai" && ENV.geminiApiKey.trim()) {
      try { return await invokeGemini({ ...params, model: ENV.geminiModel }); }
      catch (fallbackError) {
        const detail = fallbackError instanceof Error ? fallbackError.message : "Gemini fallback failed.";
        throw new Error("Primary provider returned an invalid response. Gemini fallback failed: " + detail);
      }
    }
    throw new Error("The AI provider returned an invalid response. Please try again.");
  }
  if (spendReservation) {
    const reportedCost = result.usage?.cost;
    const settledCost = typeof reportedCost === "number" && Number.isFinite(reportedCost)
      ? reportedCost
      : spendReservation.reservedUsd;
    await settleProviderSpend(spendReservation.id, settledCost, "succeeded", result.usage?.total_tokens ?? 0);
  }
  return result;
}

export async function getLLMProviderStatus() {
  const provider = resolveProvider();
  if (provider === "gemini") return verifyGeminiModel();
  if (provider === "unconfigured") return { provider, configured: false, model: "", accessible: false, message: "No chat provider is configured on the server." };
  const model = provider === "manus" ? "application-managed" : provider === "gateway" || provider === "openrouter" ? ENV.jarvisEconomyModel : ENV.openAiModel;
  if (provider === "gateway" || provider === "openrouter") {
    try {
      const response = await fetchWithBackoff(resolveModelsUrl(provider), {
        headers: { authorization: `Bearer ${resolveAuthKey(provider)}` },
      });
      if (response.status === 401 || response.status === 403) {
        try { await response.body?.cancel(); } catch { /* Ignore settled body. */ }
        return { provider, configured: true, model, accessible: false, message: `${provider === "openrouter" ? "OpenRouter" : "Vercel AI Gateway"} rejected its authentication token (HTTP ${response.status}). Check the server-side provider key.` };
      }
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* Ignore settled body. */ }
        return { provider, configured: true, model, accessible: false, message: `${provider === "openrouter" ? "OpenRouter" : "AI Gateway"} model-catalog check failed (HTTP ${response.status}).` };
      }
      try { await response.body?.cancel(); } catch { /* Ignore settled body. */ }
      return { provider, configured: true, model, accessible: true, message: `${provider === "openrouter" ? "OpenRouter" : "Vercel AI Gateway"} accepted the server authentication. Individual brain model access is checked when a brain is used.` };
    } catch {
      return { provider, configured: true, model, accessible: false, message: "Could not reach Vercel AI Gateway. Check deployment networking and try again." };
    }
  }
  return { provider, configured: true, model, accessible: null, message: `${provider} credentials are configured; send a test message to verify access.` };
}

export type ModelInfo = {
  id: string;
  object: string;
  created: number;
  owned_by: string;
};

export type ModelsResponse = {
  object: string;
  data: ModelInfo[];
};

export async function listLLMModels(): Promise<ModelsResponse> {
  const provider = resolveProvider();
  assertApiKey(provider);
  if (provider === "gemini") {
    const response = await fetchWithBackoff("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": ENV.geminiApiKey },
    });
    if (!response.ok) throw new Error(`List Gemini models failed: ${response.status} ${response.statusText}`);
    const result = await response.json() as { models?: Array<{ name?: string; displayName?: string; version?: string }> };
    return {
      object: "list",
      data: (result.models ?? []).map(model => ({
        id: model.name?.replace(/^models\//, "") ?? "",
        object: "model",
        created: 0,
        owned_by: model.displayName ?? model.version ?? "google",
      })),
    };
  }

  // Keep the original platform-model listing contract for the managed/legacy
  // provider path; OpenAI chat fallback does not implicitly change that API.
  const url = resolveModelsUrl(provider);

  const response = await fetchWithBackoff(url, {
    headers: { authorization: `Bearer ${resolveAuthKey(provider)}` },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `List LLM models failed: ${response.status} ${response.statusText} – ${errorText}`
    );
  }

  return (await response.json()) as ModelsResponse;
}
