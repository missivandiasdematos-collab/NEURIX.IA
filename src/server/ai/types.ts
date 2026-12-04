export type ProviderName = "google" | "groq" | "openrouter";

export interface AiImage {
  /** base64 puro, sem prefixo data:. */
  data: string;
  mime: string;
}

export interface AiCallInput {
  system: string;
  prompt: string;
  image?: AiImage | null;
  model: string;
  timeoutMs: number;
}

export interface AiCallResult {
  text: string;
  provider: ProviderName;
  model: string;
  ms: number;
}

export interface AiProvider {
  name: ProviderName;
  configured: boolean;
  defaultModel: string;
  timeoutMs: number;
  call(input: AiCallInput): Promise<AiCallResult>;
}

export interface RoutePlanEntry {
  provider: ProviderName;
  model: string;
}

export interface RouteAttempt {
  provider: string;
  model: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface PromptBundle {
  system: string;
  prompt: string;
}
