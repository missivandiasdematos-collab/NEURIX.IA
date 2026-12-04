import type { AnalyzeRequest, CaptureSource, Decision, ImageQuality, RiskProfile } from "../types.js";
import { NEUTRAL_DECISION } from "../types.js";
import { ApiValidationError } from "./vercel-runtime.js";
import { envNumber } from "./ai/providers.js";
import type { RawAiAnalysis } from "./ai/schema.js";

/** Minimo de confianca por perfil de risco (perfil mais agressivo aceita menos). */
export const RISK_MIN_CONFIDENCE: Record<RiskProfile, number> = {
  conservative: 72,
  moderate: 58,
  aggressive: 48,
};

export function normalizeRisk(value: unknown): RiskProfile {
  return value === "conservative" || value === "aggressive" ? value : "moderate";
}

function normalizeSource(value: unknown): CaptureSource {
  return value === "vision" ? "vision" : "upload";
}

export const MAX_IMAGE_BASE64_BYTES = 4_000_000;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function validateAnalyzeRequest(body: unknown): AnalyzeRequest {
  if (!body || typeof body !== "object") throw new ApiValidationError("Corpo da analise ausente.");
  const obj = body as Record<string, unknown>;

  const mode = obj.mode;
  if (mode !== "market" && mode !== "general") throw new ApiValidationError("mode deve ser 'market' ou 'general'.");

  const image = obj.image as Record<string, unknown> | undefined;
  if (!image || typeof image.data !== "string" || typeof image.mime !== "string") {
    throw new ApiValidationError("image.data (base64) e image.mime sao obrigatorios.");
  }
  if (!ALLOWED_MIME.has(image.mime)) throw new ApiValidationError("Formato de imagem invalido. Use PNG, JPG ou WEBP.");
  if (image.data.length === 0 || image.data.length > MAX_IMAGE_BASE64_BYTES) {
    throw new ApiValidationError("Imagem acima do limite de 4MB em base64. Reduza a captura.");
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(image.data)) throw new ApiValidationError("image.data nao e base64 valido.");

  const quality = obj.quality as Record<string, unknown> | undefined;
  if (
    !quality ||
    !isFiniteNumber(quality.width) ||
    !isFiniteNumber(quality.height) ||
    !isFiniteNumber(quality.bytes) ||
    !isFiniteNumber(quality.score)
  ) {
    throw new ApiValidationError("quality com width, height, bytes e score numericos e obrigatoria.");
  }

  if (!isFiniteNumber(obj.capturedAt)) throw new ApiValidationError("capturedAt (epoch ms) e obrigatorio.");

  let market: AnalyzeRequest["market"] = null;
  if (mode === "market" && obj.market && typeof obj.market === "object") {
    const m = obj.market as Record<string, unknown>;
    market = {
      asset: typeof m.asset === "string" ? m.asset.slice(0, 80) : "Ativo",
      symbol: typeof m.symbol === "string" ? m.symbol.slice(0, 20) : "?",
      timeframe: typeof m.timeframe === "string" ? m.timeframe.slice(0, 20) : undefined,
    };
  }

  return {
    mode,
    image: { data: image.data.replace(/\r?\n/g, ""), mime: image.mime },
    market,
    capturedAt: obj.capturedAt,
    risk: normalizeRisk(obj.risk),
    source: normalizeSource(obj.source),
    quality: {
      width: Math.max(0, Math.round(quality.width)),
      height: Math.max(0, Math.round(quality.height)),
      bytes: Math.max(0, Math.round(quality.bytes)),
      score: Math.max(0, Math.min(100, Math.round(quality.score))),
    },
  };
}

export interface GateInput {
  mode: AnalyzeRequest["mode"];
  raw: RawAiAnalysis;
  quality: ImageQuality;
  capturedAt: number;
  analyzedAt: number;
  maxAgeMs: number;
  minConfidence: number;
  verifierAgree?: boolean | null;
  /** "upload" (print) nao bloqueia por validade; "vision" (ao vivo) bloqueia. */
  source?: CaptureSource;
}

export interface GateOutput {
  finalDecision: Decision;
  gateReasons: string[];
  blocked: boolean;
}

/**
 * Porta de decisao: so libera COMPRA/VENDA quando todas as condicoes de
 * seguranca passam. Caso contrario, rebaixa para NAO FAZER NADA e explica.
 */
export function applyDecisionGate(input: GateInput): GateOutput {
  const blocks: string[] = [];
  const { raw, quality, capturedAt, analyzedAt, maxAgeMs, minConfidence } = input;

  if (input.mode === "general") {
    blocks.push("Modo geral: nenhum sinal de mercado e emitido.");
  }

  // Validade so e critico para captura AO VIVO (Vision). Em print enviado,
  // o horario do arquivo nao e confiavel, entao nao bloqueia o sinal por idade.
  const age = analyzedAt - capturedAt;
  const liveCapture = input.source === "vision";
  if (liveCapture) {
    if (!Number.isFinite(capturedAt) || capturedAt <= 0) {
      blocks.push("Horario da captura ausente: validade nao pode ser verificada.");
    } else if (age > maxAgeMs) {
      blocks.push(`Captura com ${Math.round(age / 1000)}s de idade (limite: ${Math.round(maxAgeMs / 1000)}s). Sinal expirado.`);
    } else if (age < -120_000) {
      blocks.push("Horario da captura muito a frente do servidor: relogio inconsistente.");
    }
  }

  if (quality.score < 50 || quality.width < 640 || quality.height < 360) {
    blocks.push("Qualidade da imagem insuficiente para liberar sinal (minimo 640x360 e score 50).");
  }

  if (raw.quality_ok === false) {
    blocks.push("A IA marcou a imagem como nao legivel para analise.");
  }

  if (raw.confidence < minConfidence) {
    blocks.push(`Confianca ${raw.confidence}% abaixo do minimo exigido (${minConfidence}%).`);
  }

  if (input.verifierAgree === false) {
    blocks.push("O agente verificador discordou da analise.");
  }

  if (blocks.length > 0) {
    return { finalDecision: NEUTRAL_DECISION, gateReasons: blocks, blocked: true };
  }

  if (raw.decision === NEUTRAL_DECISION) {
    return { finalDecision: NEUTRAL_DECISION, gateReasons: ["A propria IA recomendou aguardar."], blocked: false };
  }

  return {
    finalDecision: raw.decision,
    gateReasons: ["Sinal liberado: confianca, qualidade, validade e verificacao dentro dos limites."],
    blocked: false,
  };
}

export function gateSettings(env: NodeJS.ProcessEnv = process.env, risk: RiskProfile = "moderate") {
  return {
    maxAgeMs: envNumber(env, "ANALYSIS_MAX_AGE_MS", 75000),
    minConfidence: envNumber(env, "DECISION_MIN_CONFIDENCE", RISK_MIN_CONFIDENCE[risk]),
  };
}
