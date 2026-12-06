import type { AnalyzeRequest, CaptureSource, Decision, ImageQuality, RiskProfile, ScoreBreakdown, ScoreItem } from "../types.js";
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

/** Nota minima (0-10) por perfil, conforme a escala do metodo Jarvis v3. */
export const RISK_MIN_SCORE: Record<RiskProfile, number> = {
  conservative: 7,
  moderate: 6,
  aggressive: 5,
};

/** Rubrica Jarvis v3 — pesos positivos (criterios a favor da direcao escolhida). */
export const JARVIS_POSITIVE: Record<string, { label: string; points: number }> = {
  estrutura_alinhada: { label: "Estrutura alinhada", points: 2 },
  fluxo_dominante: { label: "Fluxo dominante", points: 3 },
  aceleracao: { label: "Aceleração", points: 2 },
  topos_fundos: { label: "Topos e fundos", points: 1 },
  contexto_media: { label: "Contexto (média)", points: 1 },
  macd_confirma: { label: "MACD confirma", points: 1 },
  rsi_confirma: { label: "RSI confirma", points: 1 },
};

/** Rubrica Jarvis v3 — penalidades (filtros de LOSS). */
export const JARVIS_PENALTY: Record<string, { label: string; points: number }> = {
  lateralizacao: { label: "Lateralização", points: -2 },
  fluxo_conflitante: { label: "Estrutura e fluxo brigando", points: -2 },
  imagem_ruim: { label: "Imagem ruim", points: -2 },
  explosao_tardia: { label: "Explosão tardia", points: -2 },
  desaceleracao: { label: "Desaceleração", points: -1 },
  sem_rompimento: { label: "Sem rompimento", points: -1 },
};

function normalizeKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Calcula a nota 0-10 de forma DETERMINISTICA a partir das chaves marcadas pela IA.
 * O servidor soma os pesos da rubrica (nao confia na aritmética do modelo),
 * remove duplicadas/Chaves desconhecidas e limita o resultado a [0, 10].
 */
export function computeScore(factors: string[] = [], penalties: string[] = []): ScoreBreakdown {
  const positives: ScoreItem[] = [];
  const seenPositive = new Set<string>();
  for (const rawKey of factors) {
    const key = normalizeKey(rawKey);
    const def = JARVIS_POSITIVE[key];
    if (def && !seenPositive.has(key)) {
      positives.push({ key, label: def.label, points: def.points });
      seenPositive.add(key);
    }
  }

  const pens: ScoreItem[] = [];
  const seenPenalty = new Set<string>();
  for (const rawKey of penalties) {
    const key = normalizeKey(rawKey);
    const def = JARVIS_PENALTY[key];
    if (def && !seenPenalty.has(key)) {
      pens.push({ key, label: def.label, points: def.points });
      seenPenalty.add(key);
    }
  }

  const sum =
    positives.reduce((acc, item) => acc + item.points, 0) +
    pens.reduce((acc, item) => acc + item.points, 0);
  const total = Math.max(0, Math.min(10, sum));
  return { positives, penalties: pens, total };
}

/** Categoria da nota conforme a escala do metodo Jarvis v3 (capitulo 15). */
export function scoreCategory(score: number): string {
  if (score >= 9) return "Excepcional";
  if (score >= 8) return "Muito forte";
  if (score >= 7) return "Boa oportunidade";
  if (score >= 6) return "Moderado";
  if (score >= 5) return "Muito fraco";
  return "Não operar";
}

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
  /** Nota 0-10 (Jarvis v3). Quando ausente, a checagem de nota e ignorada. */
  score?: number | null;
  minScore?: number;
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

  if (
    typeof input.score === "number" &&
    Number.isFinite(input.score) &&
    typeof input.minScore === "number" &&
    input.score < input.minScore
  ) {
    blocks.push(`Nota ${input.score}/10 abaixo do minimo do perfil (${input.minScore}/10).`);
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
    gateReasons: ["Sinal liberado pelos filtros aplicados. Consulte o estado do verificador separadamente."],
    blocked: false,
  };
}

export function gateSettings(env: NodeJS.ProcessEnv = process.env, risk: RiskProfile = "moderate") {
  return {
    maxAgeMs: envNumber(env, "ANALYSIS_MAX_AGE_MS", 75000),
    minConfidence: envNumber(env, "DECISION_MIN_CONFIDENCE", RISK_MIN_CONFIDENCE[risk]),
    minScore: envNumber(env, "DECISION_MIN_SCORE", RISK_MIN_SCORE[risk]),
  };
}
