import { ENV } from "./env";
import { MAX_PROVIDER_OUTPUT_TOKENS, MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION, MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION, MAX_PROVIDER_IMAGE_PRICE_USD, reserveProviderSpend, settleProviderSpend } from "../provider-usage";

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

export type VideoContent = { type: "video_url"; video_url: { url: string } };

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
  thinking?: Record<string, unknown>;
  reasoning?: Record<string, unknown>;
  billingUserId?: number | null;
  requestId?: string;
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

  if (part.type === "file_url" || part.type === "video_url") {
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

const hasOpenRouterProvider = () => Boolean(ENV.openRouterApiKey.trim());
type Provider = "openrouter" | "unconfigured";
const resolveProvider = (): Provider => {
  const configured = ENV.llmProvider;
  if (configured && configured !== "openrouter") {
    throw new Error("LLM_PROVIDER must be set to openrouter. Gemini, Manus, Vercel AI Gateway, and direct OpenAI routing are disabled.");
  }
  return hasOpenRouterProvider() ? "openrouter" : "unconfigured";
};
const resolveApiUrl = () => `${ENV.openRouterBaseUrl}/chat/completions`;
const resolveModelsUrl = () => `${ENV.openRouterBaseUrl}/models`;
const resolveAuthKey = () => ENV.openRouterApiKey;
const assertApiKey = (provider = resolveProvider()) => {
  if (provider === "unconfigured") throw new Error("OPENROUTER_API_KEY is not configured on the server.");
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

const RETRY_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 30_000;
// Leave headroom inside Vercel's 60-second function limit for billing settlement and response serialization.
const PROVIDER_DEADLINE_MS = 40_000;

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
  init: FetchInit,
  retryTransient = true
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
        if (!retryTransient || response.ok || !transient || attempt === RETRY_MAX_RETRIES) return response;

        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
        try { await response.body?.cancel(); } catch { /* Body already settled. */ }
        console.warn(`LLM request retry ${attempt + 1}/${RETRY_MAX_RETRIES} after status ${response.status}`);
        await sleep(Math.min(computeBackoffDelay(attempt, retryAfterMs), Math.max(0, deadline - Date.now())));
      } catch (error) {
        lastError = error;
        if (!retryTransient || controller.signal.aborted || attempt === RETRY_MAX_RETRIES) {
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

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  const requestStartedAt = Date.now();
  const provider = resolveProvider();
  assertApiKey(provider);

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
    billingUserId,
    requestId,
  } = params;

  const payload: Record<string, unknown> = {
    messages: messages.map(normalizeMessage),
  };

  const selectedModel = model ?? ENV.jarvisEconomyModel;
  if (!selectedModel) throw new Error("No OpenRouter model is configured for this request.");
  payload.model = selectedModel;
  if (model) payload.model = model;
  // OpenRouter enforces these per-request provider price ceilings for chat completions.
  payload.provider = {
    sort: "price",
    max_price: {
      prompt: MAX_PROVIDER_PROMPT_PRICE_USD_PER_MILLION,
      completion: MAX_PROVIDER_COMPLETION_PRICE_USD_PER_MILLION,
      image: MAX_PROVIDER_IMAGE_PRICE_USD,
      request: 0,
    },
  };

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

  const requestedMaxTokens = max_tokens ?? maxTokens;
  const resolvedMaxTokens = typeof requestedMaxTokens === "number"
    ? Math.min(MAX_PROVIDER_OUTPUT_TOKENS, Math.max(1, Math.floor(requestedMaxTokens)))
    : MAX_PROVIDER_OUTPUT_TOKENS;
  payload.max_tokens = resolvedMaxTokens;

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

  const imageCount = messages.reduce((total, message) => total + ensureArray(message.content).filter(part => typeof part !== "string" && part.type === "image_url").length, 0);
  const reservationStartedAt = Date.now();
  const reservation = typeof billingUserId === "number" && Number.isSafeInteger(billingUserId) && billingUserId > 0
    ? await reserveProviderSpend({
        userId: billingUserId,
        model: selectedModel,
        inputBytes: Buffer.byteLength(JSON.stringify(payload), "utf8"),
        outputTokens: resolvedMaxTokens,
        imageCount,
      })
    : null;

  if (reservation) console.info("[JARVIS chat timing]", { requestId, stage: "spend_reservation", durationMs: Date.now() - reservationStartedAt });

  let response: Response;
  const providerStartedAt = Date.now();
  try {
    response = await fetchWithBackoff(resolveApiUrl(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${resolveAuthKey()}`,
        ...(ENV.publicAppUrl ? { "HTTP-Referer": ENV.publicAppUrl } : {}),
        "X-Title": "J.A.R.V.I.S",
      },
      body: JSON.stringify(payload),
    }, false);
  } catch (error) {
    if (reservation) await settleProviderSpend(reservation.id, reservation.reservedUsd, "failed");
    throw error;
  }

  console.info("[JARVIS chat timing]", { requestId, stage: "provider_first_byte_headers", durationMs: Date.now() - providerStartedAt, status: response.status });

  if (!response.ok) {
    const status = response.status;
    const message = status === 401 || status === 403
      ? "OpenRouter rejected the server key."
      : status === 402 ? "OpenRouter has insufficient credits for this request."
      : status === 404 ? "The selected OpenRouter model was not found."
      : status === 429 ? "OpenRouter rate-limited the request."
      : status >= 500 ? "OpenRouter is temporarily unavailable."
      : `OpenRouter returned HTTP ${status}.`;
    try { await response.body?.cancel(); } catch { /* Ignore a settled response body. */ }
    if (reservation) await settleProviderSpend(reservation.id, status >= 500 ? reservation.reservedUsd : 0, "failed");
    throw new Error(message);
  }

  let result: InvokeResult;
  try {
    result = (await response.json()) as InvokeResult;
  } catch {
    if (reservation) await settleProviderSpend(reservation.id, reservation.reservedUsd, "failed");
    throw new Error("OpenRouter returned an invalid response. Please try again.");
  }
  if (reservation) {
    const settlementStartedAt = Date.now();
    const reportedCost = result.usage?.cost;
    const actualUsd = typeof reportedCost === "number" && Number.isFinite(reportedCost) && reportedCost >= 0
      ? reportedCost
      : reservation.reservedUsd;
    await settleProviderSpend(reservation.id, actualUsd, "succeeded", result.usage?.total_tokens ?? 0);
    console.info("[JARVIS chat timing]", { requestId, stage: "spend_settlement", durationMs: Date.now() - settlementStartedAt });
  }
  console.info("[JARVIS chat timing]", { requestId, stage: "llm_complete", totalDurationMs: Date.now() - requestStartedAt, model: selectedModel });
  return result;
}

export async function getLLMProviderStatus() {
  const provider = resolveProvider();
  if (provider === "unconfigured") {
    return { provider, configured: false, model: "", accessible: false, message: "OPENROUTER_API_KEY is not configured on the server." };
  }
  const model = ENV.jarvisEconomyModel;
  try {
    const response = await fetchWithBackoff(resolveModelsUrl(), {
      headers: { authorization: `Bearer ${resolveAuthKey()}` },
    });
    if (response.status === 401 || response.status === 403) {
      try { await response.body?.cancel(); } catch { /* Ignore settled body. */ }
      return { provider, configured: true, model, accessible: false, message: "OpenRouter rejected the server key. Check OPENROUTER_API_KEY in this deployment environment." };
    }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* Ignore settled body. */ }
      return { provider, configured: true, model, accessible: false, message: `OpenRouter health check failed (HTTP ${response.status}).` };
    }
    try { await response.body?.cancel(); } catch { /* Ignore settled body. */ }
    return { provider, configured: true, model, accessible: true, message: "OpenRouter accepted the server key. Individual model access is verified when a brain is used." };
  } catch {
    return { provider, configured: true, model, accessible: false, message: "Could not reach OpenRouter. Check deployment networking and try again." };
  }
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
  const response = await fetchWithBackoff(resolveModelsUrl(), {
    headers: { authorization: `Bearer ${resolveAuthKey()}` },
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`List OpenRouter models failed: ${response.status} ${response.statusText} – ${errorText}`);
  }
  return (await response.json()) as ModelsResponse;
}
