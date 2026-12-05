import { httpError, networkError, parseError, timeoutError } from "./errors.js";
import type { AiCallInput, AiCallResult, AiProvider, ProviderName } from "./types.js";

export const GOOGLE_KEY_NAMES = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "AI_GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"];
export const GROQ_KEY_NAMES = ["GROQ_API_KEY", "AI_GROQ_API_KEY"];
export const OPENROUTER_KEY_NAMES = ["OPENROUTER_API_KEY", "AI_OPENROUTER_API_KEY"];

export function firstEnv(env: NodeJS.ProcessEnv, names: string[]): string {
  for (const name of names) {
    const value = env[name];
    if (value && value.trim()) return value.trim();
  }
  return "";
}

export function envNumber(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw timeoutError(timeoutMs);
    throw networkError(err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}

async function errorSnippet(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 300);
  } catch {
    return "(sem corpo)";
  }
}

/** Google Gemini — generateContent com imagem inline e JSON forcado. */
export function createGoogleProvider(env: NodeJS.ProcessEnv): AiProvider {
  const apiKey = firstEnv(env, GOOGLE_KEY_NAMES);
  const timeoutMs = envNumber(env, "AI_GOOGLE_TIMEOUT_MS", envNumber(env, "AI_PROVIDER_TIMEOUT_MS", 25000));

  return {
    name: "google",
    configured: Boolean(apiKey),
    defaultModel: env.AI_GOOGLE_MODEL?.trim() || "gemini-3.6-flash",
    timeoutMs,
    async call(input: AiCallInput): Promise<AiCallResult> {
      const started = Date.now();
      const parts: Record<string, unknown>[] = [{ text: input.prompt }];
      if (input.image) {
        parts.push({ inline_data: { mime_type: input.image.mime, data: input.image.data } });
      }

      const response = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: input.system }] },
            contents: [{ role: "user", parts }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 2200, responseMimeType: "application/json" },
          }),
        },
        input.timeoutMs,
      );

      if (!response.ok) throw httpError(response.status, await errorSnippet(response));

      const data = (await response.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
      if (!text) throw parseError("Gemini nao retornou texto");

      return { text, provider: "google", model: input.model, ms: Date.now() - started };
    },
  };
}

interface OpenAiCompatibleOptions {
  name: ProviderName;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  defaultModel: string;
  extraHeaders?: Record<string, string>;
}

/** Groq e OpenRouter falam o protocolo OpenAI chat/completions com image_url. */
function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): AiProvider {
  return {
    name: options.name,
    configured: Boolean(options.apiKey),
    defaultModel: options.defaultModel,
    timeoutMs: options.timeoutMs,
    async call(input: AiCallInput): Promise<AiCallResult> {
      const started = Date.now();
      const content: Record<string, unknown>[] = [{ type: "text", text: input.prompt }];
      if (input.image) {
        content.push({
          type: "image_url",
          image_url: { url: `data:${input.image.mime};base64,${input.image.data}` },
        });
      }

      const response = await fetchWithTimeout(
        `${options.baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${options.apiKey}`,
            ...options.extraHeaders,
          },
          body: JSON.stringify({
            model: input.model,
            temperature: 0.2,
            // Folga para a leitura rica (4-8 reasons + score + indicators) sem
            // truncar o JSON no meio — causa do erro "objeto JSON incompleto".
            max_tokens: 2200,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: input.system },
              { role: "user", content },
            ],
          }),
        },
        input.timeoutMs,
      );

      if (!response.ok) throw httpError(response.status, await errorSnippet(response));

      const data = (await response.json()) as {
        choices?: { message?: { content?: string | { type?: string; text?: string }[] } }[];
      };
      const raw = data.choices?.[0]?.message?.content;
      const text = typeof raw === "string"
        ? raw.trim()
        : Array.isArray(raw)
          ? raw.map((part) => part.text ?? "").join("").trim()
          : "";
      if (!text) throw parseError(`${options.name} nao retornou texto`);

      return { text, provider: options.name, model: input.model, ms: Date.now() - started };
    },
  };
}

export function createGroqProvider(env: NodeJS.ProcessEnv): AiProvider {
  return createOpenAiCompatibleProvider({
    name: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKey: firstEnv(env, GROQ_KEY_NAMES),
    timeoutMs: envNumber(env, "AI_GROQ_TIMEOUT_MS", envNumber(env, "AI_PROVIDER_TIMEOUT_MS", 20000)),
    defaultModel: env.AI_GROQ_MODEL?.trim() || "meta-llama/llama-4-scout-17b-16e-instruct",
  });
}

export function createOpenRouterProvider(env: NodeJS.ProcessEnv): AiProvider {
  return createOpenAiCompatibleProvider({
    name: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: firstEnv(env, OPENROUTER_KEY_NAMES),
    timeoutMs: envNumber(env, "AI_OPENROUTER_TIMEOUT_MS", envNumber(env, "AI_PROVIDER_TIMEOUT_MS", 30000)),
    defaultModel: env.AI_OPENROUTER_MODEL?.trim() || "openrouter/free",
    extraHeaders: {
      "HTTP-Referer": env.OPENROUTER_SITE_URL?.trim() || "https://neuryx-ia.vercel.app",
      "X-Title": "NEURYX.IA",
    },
  });
}
