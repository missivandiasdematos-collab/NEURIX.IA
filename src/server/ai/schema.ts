import type { AiIndicators, AnalysisMode, Decision } from "../../types.js";
import { NEUTRAL_DECISION } from "../../types.js";
import { parseError } from "./errors.js";

export interface RawAiAnalysis {
  decision: Decision;
  confidence: number;
  summary: string;
  reasons: string[];
  risks: string[];
  indicators?: AiIndicators | null;
  findings?: string[];
  quality_ok?: boolean;
  /** Chaves da rubrica Jarvis v3 marcadas pela IA (positivos a favor da direcao). */
  scoreFactors?: string[];
  /** Chaves de penalidade (filtros de LOSS) marcadas pela IA. */
  scorePenalties?: string[];
}

/**
 * Tenta consertar um objeto JSON truncado (modelo atingiu o limite de tokens).
 * Estratégia: varre o fragmento rastreando strings/escapes e a pilha de
 * chaves/colchetes, guardando o último "ponto seguro" (antes de uma vírgula ou
 * logo após um fechamento de container). Corta nesse ponto e fecha os containers
 * abertos. Assim preservamos os campos completos do início (decision, confidence,
 * score_factors...) e descartamos apenas o membro final incompleto.
 * Retorna null se não houver nenhum membro completo para salvar.
 */
export function repairTruncatedJson(fragment: string): string | null {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let safeIndex = -1;
  let safeStack: string[] = [];

  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch);
      continue;
    }
    if (ch === "}" || ch === "]") {
      stack.pop();
      safeIndex = i + 1;
      safeStack = stack.slice();
      continue;
    }
    if (ch === ",") {
      // Tudo antes desta vírgula é um membro completo.
      safeIndex = i;
      safeStack = stack.slice();
    }
  }

  if (safeIndex <= 0) return null;
  let prefix = fragment.slice(0, safeIndex).replace(/\s+$/, "");
  if (prefix.endsWith(",")) prefix = prefix.slice(0, -1);
  if (!prefix.startsWith("{")) return null;

  let closers = "";
  for (let i = safeStack.length - 1; i >= 0; i--) {
    closers += safeStack[i] === "{" ? "}" : "]";
  }
  return prefix + closers;
}

/**
 * Extrai o primeiro objeto JSON de um texto, tolerando cercas de codigo e
 * respostas truncadas. Se o JSON veio completo, usa como está; se veio cortado
 * (sem o "}" final), tenta consertar antes de desistir.
 */
export function extractJson(text: string): unknown {
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");

  const start = cleaned.indexOf("{");
  if (start === -1) throw parseError("nenhum objeto JSON encontrado");
  const end = cleaned.lastIndexOf("}");

  if (end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      /* caiu no reparo abaixo */
    }
  }

  const repaired = repairTruncatedJson(cleaned.slice(start));
  if (repaired !== null) {
    try {
      return JSON.parse(repaired);
    } catch {
      /* reparo nao bastou */
    }
  }

  if (end <= start) throw parseError("objeto JSON incompleto");
  throw parseError("JSON malformado");
}

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function normalizeDecision(value: unknown): Decision | null {
  if (typeof value !== "string") return null;
  const v = stripAccents(value).toUpperCase().replace(/[_\-.]+/g, " ").trim();

  if (["COMPRA", "BUY", "CALL", "LONG", "COMPRAR"].includes(v)) return "COMPRA";
  if (["VENDA", "SELL", "PUT", "SHORT", "VENDER"].includes(v)) return "VENDA";
  if (
    ["NAO FAZER NADA", "NAO FAZER NADA!", "NEUTRO", "NEUTRAL", "HOLD", "WAIT", "AGUARDAR", "NENHUM", "NONE", "SKIP"].includes(v)
  ) {
    return NEUTRAL_DECISION;
  }
  return null;
}

function toStringArray(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, max);
}

function toIndicators(value: unknown): AiIndicators | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const result: AiIndicators = {};
  for (const key of ["trend", "support", "resistance", "volatility", "pattern"] as const) {
    const item = source[key];
    if (typeof item === "string" && item.trim()) result[key] = item.trim().slice(0, 200);
  }
  return Object.keys(result).length > 0 ? result : null;
}

export function parseAnalysis(text: string, mode: AnalysisMode): RawAiAnalysis {
  const data = extractJson(text);
  if (!data || typeof data !== "object") throw parseError("raiz nao e objeto");
  const obj = data as Record<string, unknown>;

  const rawConfidence = typeof obj.confidence === "number" ? obj.confidence : Number(obj.confidence);
  if (!Number.isFinite(rawConfidence)) throw parseError("confidence ausente ou nao numerica");
  const confidence = Math.max(0, Math.min(100, Math.round(rawConfidence)));

  const summary = typeof obj.summary === "string" ? obj.summary.trim().slice(0, 1200) : "";
  const reasons = toStringArray(obj.reasons, 8);
  const risks = toStringArray(obj.risks, 6);
  const findings = toStringArray(obj.findings, 8);
  const scoreFactors = toStringArray(obj.score_factors, 12);
  const scorePenalties = toStringArray(obj.score_penalties, 12);

  let decision = normalizeDecision(obj.decision);
  if (mode === "general") {
    decision = NEUTRAL_DECISION;
  } else if (!decision) {
    throw parseError("decision ausente ou desconhecida");
  }

  if (!summary && reasons.length === 0 && findings.length === 0) {
    throw parseError("sem summary, reasons ou findings");
  }

  const qualityOk = typeof obj.quality_ok === "boolean" ? obj.quality_ok : undefined;

  return {
    decision,
    confidence,
    summary: summary || "Analise visual concluida.",
    reasons,
    risks,
    indicators: toIndicators(obj.indicators),
    findings: mode === "general" ? findings : undefined,
    quality_ok: qualityOk,
    scoreFactors: mode === "market" ? scoreFactors : undefined,
    scorePenalties: mode === "market" ? scorePenalties : undefined,
  };
}

/** Analises operacionais exigem JSON integral e campos essenciais completos.
 * Reparar fragmentos e util para diagnostico, mas nao prova que riscos ou
 * penalidades nao foram cortados. Na duvida o router tenta outro modelo. */
function extractCompleteJson(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  let data: unknown;
  try {
    if (start < 0 || end <= start) throw new Error("incompleto");
    data = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw parseError("JSON incompleto ou malformado");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw parseError("raiz nao e objeto");
  return data as Record<string, unknown>;
}

export function parseCompleteAnalysis(text: string, mode: AnalysisMode): RawAiAnalysis {
  const obj = extractCompleteJson(text);
  const strings = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim().length > 0);
  if (!((typeof obj.confidence === "number" && Number.isFinite(obj.confidence)) || (typeof obj.confidence === "string" && obj.confidence.trim() !== "" && Number.isFinite(Number(obj.confidence))))) throw parseError("confidence ausente");
  if (typeof obj.quality_ok !== "boolean") throw parseError("quality_ok ausente");
  if (typeof obj.summary !== "string" || !obj.summary.trim()) throw parseError("summary ausente");
  if (!strings(obj.risks) || (obj.risks as unknown[]).length === 0) throw parseError("riscos ausentes ou incompletos");
  if (mode === "market") {
    if (!strings(obj.score_factors) || !strings(obj.score_penalties)) throw parseError("criterios da nota ausentes");
    if (!strings(obj.reasons) || (obj.reasons as unknown[]).length === 0) throw parseError("leitura tecnica ausente");
  } else if (!strings(obj.findings) || (obj.findings as unknown[]).length === 0) {
    throw parseError("observacoes ausentes");
  }
  return parseAnalysis(text, mode);
}

export interface VerifierParsed {
  agree: boolean;
  note?: string;
}

export function parseVerifier(text: string): VerifierParsed {
  const obj = extractCompleteJson(text);
  if (typeof obj.agree !== "boolean") throw parseError("verificador sem decisao valida");
  const agree = obj.agree;
  const note = typeof obj.note === "string" ? obj.note.trim().slice(0, 400) : undefined;
  return { agree, note };
}
