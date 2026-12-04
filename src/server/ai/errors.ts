import type { RouteAttempt } from "./types.js";

export type AiErrorCode =
  | "TIMEOUT"
  | "HTTP"
  | "NETWORK"
  | "PARSE"
  | "AUTH"
  | "ALL_PROVIDERS_FAILED";

export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly attempts?: RouteAttempt[];

  constructor(message: string, code: AiErrorCode, retryable: boolean, status?: number, attempts?: RouteAttempt[]) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.retryable = retryable;
    this.status = status;
    this.attempts = attempts;
  }
}

export function httpError(status: number, snippet: string): AiError {
  const retryable = status === 429 || status >= 500;
  const code = status === 401 || status === 403 ? "AUTH" : "HTTP";
  return new AiError(`Provedor respondeu HTTP ${status}: ${snippet.slice(0, 220)}`, code, retryable, status);
}

export function timeoutError(ms: number): AiError {
  return new AiError(`Provedor excedeu o timeout de ${ms}ms.`, "TIMEOUT", true);
}

export function networkError(message: string): AiError {
  return new AiError(`Falha de rede ao chamar provedor: ${message}`, "NETWORK", true);
}

export function parseError(message: string): AiError {
  return new AiError(`Resposta da IA invalida: ${message}`, "PARSE", true);
}
