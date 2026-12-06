export type AnalysisMode = "market" | "general";

/** Postura de risco: controla o minimo de confianca e a agressividade do prompt. */
export type RiskProfile = "conservative" | "moderate" | "aggressive";

/** Origem da captura: "upload" (print enviado) ou "vision" (quadro ao vivo). */
export type CaptureSource = "upload" | "vision";

export type Decision = "COMPRA" | "VENDA" | "NAO FAZER NADA";

export const NEUTRAL_DECISION: Decision = "NAO FAZER NADA";

export const DISCLAIMER =
  "Analise probabilistica gerada por IA a partir de uma imagem. Nao e recomendacao financeira, nao garante resultado e nao executa operacoes. Opere por sua conta e risco.";

export interface ImageQuality {
  width: number;
  height: number;
  bytes: number;
  /** 0-100, estimativa client-side de legibilidade da captura. */
  score: number;
}

export interface MarketContext {
  asset: string;
  symbol: string;
  timeframe?: string;
}

export interface AnalyzeRequest {
  mode: AnalysisMode;
  image: { data: string; mime: string };
  market?: MarketContext | null;
  capturedAt: number;
  quality: ImageQuality;
  risk?: RiskProfile;
  source?: CaptureSource;
}

export interface AiIndicators {
  trend?: string;
  support?: string;
  resistance?: string;
  volatility?: string;
  pattern?: string;
}

export interface ProviderAttempt {
  provider: string;
  model: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface VerifierVerdict {
  ok: boolean;
  note?: string;
}

/** Item da rubrica Jarvis v3 (criterio positivo ou penalidade). */
export interface ScoreItem {
  key: string;
  label: string;
  points: number;
}

/** Detalhamento da nota 0-10 calculada pelo metodo Jarvis v3. */
export interface ScoreBreakdown {
  positives: ScoreItem[];
  penalties: ScoreItem[];
  total: number;
}

export interface AnalyzeResponse {
  id: string;
  mode: AnalysisMode;
  /** Decisao bruta sugerida pela IA. */
  decision: Decision;
  /** Decisao final apos o porta de decisao (pode ser rebaixada para NAO FAZER NADA). */
  finalDecision: Decision;
  confidence: number;
  summary: string;
  reasons: string[];
  risks: string[];
  indicators?: AiIndicators | null;
  findings?: string[];
  gateReasons: string[];
  provider: { name: string; model: string };
  attempts: ProviderAttempt[];
  verifier?: VerifierVerdict | null;
  verifierStatus?: "agreed" | "disagreed" | "unavailable" | "disabled" | "not_needed";
  source?: CaptureSource;
  maxAgeMs?: number;
  tookMs: number;
  capturedAt: number;
  analyzedAt: number;
  freshnessMs: number;
  memory: "saved" | "off" | "error";
  simulated?: boolean;
  risk?: RiskProfile;
  /** Nota 0-10 do metodo Jarvis v3 (apenas modo mercado). */
  score?: number | null;
  scoreBreakdown?: ScoreBreakdown | null;
  /** Categoria da nota (ex.: "Boa oportunidade", "Muito forte"). */
  category?: string | null;
  disclaimer: string;
}

export interface ProviderHealth {
  google: boolean;
  groq: boolean;
  openrouter: boolean;
}

export interface AuthStatus {
  gateEnabled: boolean;
  providers: ProviderHealth;
  memory: boolean;
  demo: boolean;
  verifier: boolean;
}

export type FeedbackOutcome = "gain" | "loss" | "skip";

export interface FeedbackRequest {
  analysisId: string;
  outcome: FeedbackOutcome;
  note?: string;
}
