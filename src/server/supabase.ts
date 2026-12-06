import type { AnalyzeResponse, FeedbackOutcome } from "../types.js";
import { log } from "./ai/logger.js";

export interface MemoryConfig {
  url: string;
  key: string;
  enabled: boolean;
}

export function getMemoryConfig(env: NodeJS.ProcessEnv = process.env): MemoryConfig {
  const url = (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_KEY ?? env.SUPABASE_ANON_KEY ?? "").trim();
  return { url, key, enabled: Boolean(url && key) };
}

async function supabaseFetch(config: MemoryConfig, path: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    return await fetch(`${config.url}/rest/v1/${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        apikey: config.key,
        authorization: `Bearer ${config.key}`,
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export type MemoryStatus = "saved" | "off" | "error";

/** Persistencia best-effort: falha de memoria nunca derruba a analise. */
export async function saveAnalysis(config: MemoryConfig, response: AnalyzeResponse): Promise<MemoryStatus> {
  if (!config.enabled) return "off";
  try {
    const row = {
      id: response.id,
      mode: response.mode,
      decision: response.decision,
      final_decision: response.finalDecision,
      confidence: response.confidence,
      summary: response.summary,
      reasons: response.reasons,
      risks: response.risks,
      findings: response.findings ?? null,
      indicators: response.indicators ?? null,
      gate_reasons: response.gateReasons,
      provider: response.provider.name,
      model: response.provider.model,
      took_ms: response.tookMs,
      captured_at: new Date(response.capturedAt).toISOString(),
      analyzed_at: new Date(response.analyzedAt).toISOString(),
      freshness_ms: response.freshnessMs,
      simulated: response.simulated ?? false,
    };
    const res = await supabaseFetch(config, "neuryx_analyses", {
      method: "POST",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      log("memory_save_fail", { status: res.status });
      return "error";
    }
    return "saved";
  } catch (err) {
    log("memory_save_error", { reason: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
    return "error";
  }
}

export async function saveFeedback(
  config: MemoryConfig,
  analysisId: string,
  outcome: FeedbackOutcome,
  note?: string,
): Promise<MemoryStatus> {
  if (!config.enabled) return "off";
  try {
    const res = await supabaseFetch(config, `neuryx_analyses?id=eq.${encodeURIComponent(analysisId)}`, {
      method: "PATCH",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({
        feedback: outcome,
        feedback_note: note?.slice(0, 500) ?? null,
        feedback_at: new Date().toISOString(),
      }),
    });
    if (!res.ok) {
      log("memory_feedback_fail", { status: res.status });
      return "error";
    }
    const rows: unknown = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return "error";
    return "saved";
  } catch (err) {
    log("memory_feedback_error", { reason: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
    return "error";
  }
}
