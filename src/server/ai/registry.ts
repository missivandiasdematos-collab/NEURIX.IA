import { createGoogleProvider, createGroqProvider, createOpenRouterProvider } from "./providers.js";
import type { AiProvider, ProviderName, RoutePlanEntry } from "./types.js";

export function buildRegistry(env: NodeJS.ProcessEnv = process.env): AiProvider[] {
  return [createGoogleProvider(env), createGroqProvider(env), createOpenRouterProvider(env)].filter(
    (provider) => provider.configured,
  );
}

/**
 * Classifica cada modelo da lista de preferencias:
 * - "gemini*" -> Google
 * - "openrouter/...", com "/" ou ":free" -> OpenRouter
 * - demais nomes simples -> Groq
 */
export function classifyModel(model: string): ProviderName {
  const m = model.trim().toLowerCase();
  if (m.startsWith("gemini")) return "google";
  if (m.startsWith("openrouter") || m.includes("/") || m.includes(":")) return "openrouter";
  return "groq";
}

export function parseModelPreferences(raw: string | undefined): RoutePlanEntry[] {
  if (!raw) return [];
  const entries: RoutePlanEntry[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const model = part.trim();
    if (!model) continue;
    const provider = classifyModel(model);
    const key = `${provider}:${model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ provider, model });
  }
  return entries;
}

/** Plano ordenado: preferencias configuradas primeiro, depois defaults dos provedores ativos. */
export function buildRoutePlan(env: NodeJS.ProcessEnv, registry: AiProvider[]): RoutePlanEntry[] {
  const configured = new Set(registry.map((provider) => provider.name));
  const plan: RoutePlanEntry[] = [];
  const seen = new Set<string>();

  const push = (entry: RoutePlanEntry) => {
    const key = `${entry.provider}:${entry.model}`;
    if (seen.has(key) || !configured.has(entry.provider)) return;
    seen.add(key);
    plan.push(entry);
  };

  for (const entry of parseModelPreferences(env.AI_VISION_MODEL_PREFERENCES)) push(entry);
  for (const provider of registry) push({ provider: provider.name, model: provider.defaultModel });

  return plan;
}
