import { ENV } from "./env";
import type { InvokeParams, InvokeResult, Message, MessageContent } from "./llm";

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };
type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };

type GeminiResponse = {
  responseId?: string;
  modelVersion?: string;
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: { message?: string; status?: string };
};

export async function verifyGeminiModel() {
  const apiKey = ENV.geminiApiKey.trim();
  const model = ENV.geminiModel.trim();
  if (!apiKey) {
    return { provider: "gemini" as const, configured: false, model, accessible: false, message: "GEMINI_API_KEY is not configured in this server environment." };
  }
  if (!model) {
    return { provider: "gemini" as const, configured: true, model, accessible: false, message: "GEMINI_MODEL is empty; set a valid Gemini model identifier." };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, {
      headers: { "x-goog-api-key": apiKey },
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({})) as { name?: string; displayName?: string; error?: { message?: string } };
    if (!response.ok) {
      return { provider: "gemini" as const, configured: true, model, accessible: false, message: data.error?.message || `Google Gemini metadata check failed (${response.status}).` };
    }
    return { provider: "gemini" as const, configured: true, model: data.name?.replace(/^models\//, "") || model, accessible: true, message: data.displayName ? `${data.displayName} is available to this API key.` : "The configured Gemini model is available to this API key." };
  } catch (error) {
    return { provider: "gemini" as const, configured: true, model, accessible: false, message: controller.signal.aborted
      ? "Gemini model verification timed out after 10 seconds."
      : error instanceof Error ? error.message : "Gemini model verification failed." };
  } finally {
    clearTimeout(timeout);
  }
}

const contentsFor = (messages: Message[]) => {
  let systemText = "";
  const contents: GeminiContent[] = [];

  for (const message of messages) {
    if (message.role === "system") {
      const text = ensureArray(message.content).map(textFromPart).filter(Boolean).join("\n");
      if (text) systemText = [systemText, text].filter(Boolean).join("\n\n");
      continue;
    }
    if (message.role !== "user" && message.role !== "assistant") {
      throw new Error(`Gemini chat does not support the '${message.role}' message role.`);
    }
    const parts = ensureArray(message.content).map(toGeminiPart);
    if (!parts.length) throw new Error("Gemini chat messages must contain text or an inline attachment.");
    contents.push({ role: message.role === "assistant" ? "model" : "user", parts });
  }

  if (!contents.length) throw new Error("Gemini needs at least one user or assistant message.");
  return { systemText, contents };
};

const ensureArray = (content: MessageContent | MessageContent[]) => Array.isArray(content) ? content : [content];

function textFromPart(part: MessageContent) {
  if (typeof part === "string") return part;
  if (part.type === "text") return part.text;
  return "";
}

function inlineData(url: string, fallbackMimeType?: string) {
  const match = /^data:([^;,]+);base64,([\s\S]*)$/.exec(url);
  if (!match) {
    throw new Error("Gemini file attachments must be supplied as browser data URLs; external file URLs are not fetched by the server.");
  }
  return { mimeType: fallbackMimeType || match[1], data: match[2] };
}

function toGeminiPart(part: MessageContent): GeminiPart {
  if (typeof part === "string") return { text: part };
  if (part.type === "text") return { text: part.text };
  if (part.type === "image_url") return { inlineData: inlineData(part.image_url.url) };
  if (part.type === "file_url") return { inlineData: inlineData(part.file_url.url, part.file_url.mime_type) };
  throw new Error("Gemini received an unsupported message content type.");
}

export async function invokeGemini(params: InvokeParams): Promise<InvokeResult> {
  const apiKey = ENV.geminiApiKey.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const model = (params.model ?? ENV.geminiModel).trim();
  if (!model) throw new Error("GEMINI_MODEL must contain a supported Gemini model identifier.");

  const { systemText, contents } = contentsFor(params.messages);
  const body = {
    contents,
    ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
    generationConfig: { maxOutputTokens: params.max_tokens ?? params.maxTokens ?? 1400 },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 50_000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({})) as GeminiResponse;
    if (!response.ok) {
      const detail = data.error?.message || response.statusText || "Unknown Gemini API error";
      throw new Error(`Gemini API request failed (${response.status}): ${detail}`);
    }

    const candidate = data.candidates?.[0];
    const content = candidate?.content?.parts
      ?.filter(part => typeof part.text === "string" && !part.thought)
      .map(part => part.text)
      .join("")
      .trim();
    if (!content) {
      const reason = candidate?.finishReason || data.promptFeedback?.blockReason;
      throw new Error(reason
        ? `Gemini returned no text content (reason: ${reason}). Try rephrasing the message.`
        : "Gemini returned no usable text response.");
    }

    return {
      id: data.responseId || `gemini-${Date.now()}`,
      created: Math.floor(Date.now() / 1000),
      model: data.modelVersion || model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: candidate?.finishReason ?? null }],
      ...(data.usageMetadata ? { usage: {
        prompt_tokens: data.usageMetadata.promptTokenCount ?? 0,
        completion_tokens: data.usageMetadata.candidatesTokenCount ?? 0,
        total_tokens: data.usageMetadata.totalTokenCount ?? 0,
      } } : {}),
    };
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Gemini request timed out after 50 seconds. Please retry; your message remains in the conversation.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
