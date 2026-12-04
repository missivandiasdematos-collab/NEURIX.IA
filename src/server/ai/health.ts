import { firstEnv, GOOGLE_KEY_NAMES, GROQ_KEY_NAMES, OPENROUTER_KEY_NAMES } from "./providers.js";
import type { ProviderHealth } from "../../types.js";
import { getMemoryConfig } from "../supabase.js";

export function providerHealth(env: NodeJS.ProcessEnv = process.env): ProviderHealth {
  return {
    google: Boolean(firstEnv(env, GOOGLE_KEY_NAMES)),
    groq: Boolean(firstEnv(env, GROQ_KEY_NAMES)),
    openrouter: Boolean(firstEnv(env, OPENROUTER_KEY_NAMES)),
  };
}

export function demoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AI_DEMO_MODE === "1" && env.VERCEL_ENV !== "production" && env.NODE_ENV !== "production";
}

export function verifierEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.AI_ENABLE_VERIFIER ?? "").toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function systemHealth(env: NodeJS.ProcessEnv = process.env) {
  return {
    providers: providerHealth(env),
    memory: getMemoryConfig(env).enabled,
    demo: demoEnabled(env),
    verifier: verifierEnabled(env),
  };
}
