import { AiError } from "./errors.js";
import { log } from "./logger.js";
import { envNumber } from "./providers.js";
import type { AiCallResult, AiImage, AiProvider, RouteAttempt, RoutePlanEntry } from "./types.js";

export interface RouterInput {
  system: string;
  prompt: string;
  image?: AiImage | null;
  /**
   * Valida o texto bruto retornado pelo provedor (ex.: parseAnalysis).
   * Se lancar, a tentativa conta como falha e o router tenta o proximo
   * provedor/modelo — em vez de devolver um JSON truncado como sucesso.
   */
  validate?: (text: string) => void;
}

export interface RouterOutput {
  result: AiCallResult;
  attempts: RouteAttempt[];
}

export async function runWithFallback(
  registry: AiProvider[],
  plan: RoutePlanEntry[],
  input: RouterInput,
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
): Promise<RouterOutput> {
  const maxAttempts = Math.max(1, envNumber(env, "AI_MAX_PROVIDER_ATTEMPTS", 3));
  const totalDeadlineMs = envNumber(env, "AI_TOTAL_DEADLINE_MS", 50000);
  const started = now();
  const attempts: RouteAttempt[] = [];

  for (const entry of plan) {
    if (attempts.length >= maxAttempts) break;
    const remaining = totalDeadlineMs - (now() - started);
    if (remaining <= 500) break;

    const provider = registry.find((item) => item.name === entry.provider);
    if (!provider || !provider.configured) continue;

    const timeoutMs = Math.min(provider.timeoutMs, remaining);
    const attemptStart = now();
    try {
      const result = await provider.call({ ...input, model: entry.model, timeoutMs });
      // Um HTTP 200 com JSON truncado/incompleto NAO e sucesso: valida antes
      // de aceitar, para que o fallback entre em acao.
      if (input.validate) input.validate(result.text);
      attempts.push({ provider: entry.provider, model: entry.model, ok: true, ms: now() - attemptStart });
      log("ai_attempt_ok", { provider: entry.provider, model: entry.model, ms: result.ms });
      return { result, attempts };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      attempts.push({ provider: entry.provider, model: entry.model, ok: false, ms: now() - attemptStart, error: message.slice(0, 240) });
      log("ai_attempt_fail", { provider: entry.provider, model: entry.model, reason: message.slice(0, 160) });
    }
  }

  throw new AiError(
    attempts.length === 0
      ? "Nenhum provedor de IA disponivel para esta analise."
      : "Todos os provedores de IA falharam ou excederam o prazo.",
    "ALL_PROVIDERS_FAILED",
    false,
    502,
    attempts,
  );
}
