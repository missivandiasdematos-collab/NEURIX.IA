import { randomUUID } from "node:crypto";
import type { AnalyzeResponse, ProviderAttempt } from "../src/types.js";
import { DISCLAIMER, NEUTRAL_DECISION } from "../src/types.js";
import { authorizeRequest, getAccessConfig } from "../src/server/access.js";
import { applyDecisionGate, computeScore, gateSettings, scoreCategory, validateAnalyzeRequest } from "../src/server/analysis-core.js";
import { buildAnalystPrompt, buildVerifierPrompt } from "../src/server/ai/agents.js";
import { AiError } from "../src/server/ai/errors.js";
import { demoEnabled, verifierEnabled } from "../src/server/ai/health.js";
import { log } from "../src/server/ai/logger.js";
import { buildRegistry, buildRoutePlan } from "../src/server/ai/registry.js";
import { runWithFallback } from "../src/server/ai/router.js";
import { parseCompleteAnalysis, parseVerifier } from "../src/server/ai/schema.js";
import { getMemoryConfig, saveAnalysis } from "../src/server/supabase.js";
import {
  ApiValidationError,
  errorJson,
  json,
  readJson,
  toVercelHandler,
  type ApiHandler,
} from "../src/server/vercel-runtime.js";

function buildDemoResponse(request: ReturnType<typeof validateAnalyzeRequest>, started: number): AnalyzeResponse {
  const analyzedAt = Date.now();
  return {
    id: randomUUID(),
    mode: request.mode,
    decision: NEUTRAL_DECISION,
    finalDecision: NEUTRAL_DECISION,
    confidence: 0,
    summary:
      "MODO DEMONSTRACAO: nenhum provedor de IA real esta configurado neste ambiente. Esta resposta e simulada e nao le a imagem.",
    reasons: [
      "Fluxo completo demonstrado: upload, validacao, gate e resultado.",
      "Configure GEMINI_API_KEY, GROQ_API_KEY ou OPENROUTER_API_KEY para analise real.",
    ],
    risks: ["Resposta simulada: nao use para nenhuma decisao real."],
    indicators: null,
    findings: request.mode === "general" ? ["Demonstracao do modo geral."] : undefined,
    gateReasons: ["Modo demonstracao ativo: sinais reais bloqueados."],
    provider: { name: "demo", model: "simulado" },
    attempts: [],
    verifier: null,
    tookMs: analyzedAt - started,
    capturedAt: request.capturedAt,
    analyzedAt,
    freshnessMs: analyzedAt - request.capturedAt,
    memory: "off",
    simulated: true,
    risk: request.risk,
    score: null,
    scoreBreakdown: null,
    category: null,
    disclaimer: DISCLAIMER,
  };
}

export const handler: ApiHandler = async (req) => {
  const started = Date.now();
  const env = process.env;

  if (req.method !== "POST") return errorJson("Metodo nao permitido.", 405, "METHOD");

  const auth = authorizeRequest(req, getAccessConfig(env), env);
  if (!auth.ok) return errorJson(auth.message, auth.status, "AUTH");

  let request;
  try {
    request = validateAnalyzeRequest(await readJson(req, 4_600_000));
  } catch (err) {
    if (err instanceof ApiValidationError) return errorJson(err.message, 400, "BAD_REQUEST");
    throw err;
  }

  const registry = buildRegistry(env);
  if (registry.length === 0) {
    if (demoEnabled(env)) {
      log("analyze_demo", { mode: request.mode });
      return json(buildDemoResponse(request, started));
    }
    return errorJson(
      "Nenhum provedor de IA configurado. Defina GEMINI_API_KEY, GROQ_API_KEY ou OPENROUTER_API_KEY.",
      503,
      "NO_PROVIDERS",
    );
  }

  const { system, prompt } = buildAnalystPrompt(request.mode, request.market, request.quality, request.risk);
  const plan = buildRoutePlan(env, registry);

  let result;
  let attempts: ProviderAttempt[];
  try {
    const routed = await runWithFallback(
      registry,
      plan,
      {
        system,
        prompt,
        image: request.image,
        // Se o modelo devolver JSON truncado/incompleto, esta validacao falha
        // e o router tenta o proximo provedor automaticamente.
        validate: (text) => {
          parseCompleteAnalysis(text, request.mode);
        },
      },
      { ...env, AI_TOTAL_DEADLINE_MS: String(Math.min(Number(env.AI_TOTAL_DEADLINE_MS) > 0 ? Number(env.AI_TOTAL_DEADLINE_MS) : 50000, 48000)) },
    );
    result = routed.result;
    attempts = routed.attempts;
  } catch (err) {
    if (err instanceof AiError) {
      return json(
        {
          error: err.message,
          code: err.code,
          attempts: err.attempts ?? [],
          disclaimer: DISCLAIMER,
        },
        err.status ?? 502,
      );
    }
    throw err;
  }

  let raw;
  try {
    raw = parseCompleteAnalysis(result.text, request.mode);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Resposta invalida da IA.";
    return json({ error: message, code: "PARSE", attempts, disclaimer: DISCLAIMER }, 502);
  }

  let verifier: AnalyzeResponse["verifier"] = null;
  let verifierStatus: NonNullable<AnalyzeResponse["verifierStatus"]> = verifierEnabled(env) ? "not_needed" : "disabled";
  if (verifierEnabled(env) && request.mode === "market" && raw.decision !== NEUTRAL_DECISION) {
    try {
      const provider = registry.find((item) => item.name === result.provider)!;
      const verifierPrompt = buildVerifierPrompt(raw);
      // Reserva 5s para persistencia e retorno antes do limite da funcao.
      const remaining = 55_000 - (Date.now() - started);
      if (remaining < 1000) throw new Error("Tempo insuficiente para verificar");
      const verdict = await provider.call({
        ...verifierPrompt,
        image: request.image,
        model: result.model,
        timeoutMs: Math.min(provider.timeoutMs, 8000, remaining),
      });
      const parsed = parseVerifier(verdict.text);
      verifier = { ok: parsed.agree, note: parsed.note };
      verifierStatus = parsed.agree ? "agreed" : "disagreed";
    } catch (err) {
      log("verifier_skip", { reason: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
      verifier = null;
      verifierStatus = "unavailable";
    }
  }

  const analyzedAt = Date.now();
  const settings = gateSettings(env, request.risk);

  // Nota Jarvis v3: calculada no servidor a partir dos criterios marcados pela IA.
  const scoreBreakdown = request.mode === "market" ? computeScore(raw.scoreFactors, raw.scorePenalties) : null;
  const score = scoreBreakdown ? scoreBreakdown.total : null;
  const category = score !== null ? scoreCategory(score) : null;

  const gate = applyDecisionGate({
    mode: request.mode,
    raw,
    quality: request.quality,
    capturedAt: request.capturedAt,
    analyzedAt,
    maxAgeMs: settings.maxAgeMs,
    minConfidence: settings.minConfidence,
    verifierAgree: verifier?.ok ?? null,
    source: request.source,
    score,
    minScore: settings.minScore,
  });

  const response: AnalyzeResponse = {
    id: randomUUID(),
    mode: request.mode,
    decision: raw.decision,
    finalDecision: gate.finalDecision,
    confidence: raw.confidence,
    summary: raw.summary,
    reasons: raw.reasons,
    risks: raw.risks,
    indicators: raw.indicators ?? null,
    findings: raw.findings,
    gateReasons: gate.gateReasons,
    provider: { name: result.provider, model: result.model },
    attempts,
    verifier,
    verifierStatus,
    source: request.source,
    maxAgeMs: settings.maxAgeMs,
    tookMs: analyzedAt - started,
    capturedAt: request.capturedAt,
    analyzedAt,
    freshnessMs: analyzedAt - request.capturedAt,
    memory: "off",
    risk: request.risk,
    score,
    scoreBreakdown,
    category,
    disclaimer: DISCLAIMER,
  };

  response.memory = await saveAnalysis(getMemoryConfig(env), response);
  log("analyze_ok", {
    mode: request.mode,
    provider: result.provider,
    model: result.model,
    decision: response.finalDecision,
    blocked: gate.blocked,
    ms: response.tookMs,
    memory: response.memory,
  });

  return json(response);
};

const vercelHandler = toVercelHandler(handler);
export const GET = vercelHandler.GET;
export const POST = vercelHandler.POST;
export default vercelHandler;
