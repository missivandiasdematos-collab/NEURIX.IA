import type { AnalyzeResponse, Decision, FeedbackOutcome, RiskProfile } from "../types";

const HISTORY_KEY = "neuryx:history";
const MAX_ENTRIES = 60;

export interface HistoryEntry {
  id: string;
  at: number;
  mode: "market" | "general";
  asset: string;
  decision: Decision;
  finalDecision: Decision;
  confidence: number;
  provider: string;
  model: string;
  outcome?: FeedbackOutcome;
  simulated?: boolean;
  risk?: RiskProfile;
  score?: number | null;
  feedbackSync?: "saved" | "off" | "error";
}

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]).slice(0, MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

function persist(entries: HistoryEntry[]): boolean {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
    return true;
  } catch {
    return false;
  }
}

export function pushHistory(response: AnalyzeResponse, asset: string): HistoryEntry[] {
  const entry: HistoryEntry = {
    id: response.id,
    at: response.analyzedAt,
    mode: response.mode,
    asset,
    decision: response.decision,
    finalDecision: response.finalDecision,
    confidence: response.confidence,
    provider: response.provider.name,
    model: response.provider.model,
    simulated: response.simulated,
    risk: response.risk,
    score: response.score ?? null,
  };
  const entries = [entry, ...loadHistory().filter((item) => item.id !== entry.id)].slice(0, MAX_ENTRIES);
  persist(entries);
  return entries;
}

export function setOutcome(id: string, outcome: FeedbackOutcome, feedbackSync: "saved" | "off" | "error" = "off"): { entries: HistoryEntry[]; persisted: boolean } {
  const entries = loadHistory().map((entry) => (entry.id === id ? { ...entry, outcome, feedbackSync } : entry));
  return { entries, persisted: entries.some((entry) => entry.id === id) && persist(entries) };
}

export interface AccuracyStats {
  total: number;
  rated: number;
  gains: number;
  losses: number;
  accuracy: number | null;
  /** Precisao acumulada ponto a ponto para o sparkline. */
  trend: number[];
}

export function accuracyStats(entries: HistoryEntry[]): AccuracyStats {
  const rated = entries.filter((entry) => entry.mode === "market" && !entry.simulated && entry.finalDecision !== "NAO FAZER NADA" && (entry.outcome === "gain" || entry.outcome === "loss"));
  const gains = rated.filter((entry) => entry.outcome === "gain").length;
  const losses = rated.filter((entry) => entry.outcome === "loss").length;

  const chronological = [...rated].sort((a, b) => a.at - b.at);
  let runningGains = 0;
  const trend: number[] = [];
  chronological.forEach((entry, index) => {
    if (entry.outcome === "gain") runningGains += 1;
    trend.push(Math.round((runningGains / (index + 1)) * 100));
  });

  return {
    total: entries.length,
    rated: rated.length,
    gains,
    losses,
    accuracy: rated.length > 0 ? Math.round((gains / rated.length) * 1000) / 10 : null,
    trend,
  };
}

export interface RiskAccuracy {
  risk: RiskProfile;
  rated: number;
  gains: number;
  accuracy: number | null;
}

const RISK_ORDER: RiskProfile[] = ["conservative", "moderate", "aggressive"];

/** Precisao real separada por perfil de risco (so conta analises avaliadas). */
export function accuracyByRisk(entries: HistoryEntry[]): RiskAccuracy[] {
  return RISK_ORDER.map((risk) => {
    const rated = entries.filter(
      (entry) => entry.mode === "market" && !entry.simulated && entry.finalDecision !== "NAO FAZER NADA" && entry.risk === risk && (entry.outcome === "gain" || entry.outcome === "loss"),
    );
    const gains = rated.filter((entry) => entry.outcome === "gain").length;
    return {
      risk,
      rated: rated.length,
      gains,
      accuracy: rated.length > 0 ? Math.round((gains / rated.length) * 1000) / 10 : null,
    };
  });
}

export function sparklinePoints(trend: number[], width = 120, height = 44): string {
  if (trend.length === 0) return "";
  const step = trend.length > 1 ? width / (trend.length - 1) : 0;
  return trend
    .map((value, index) => {
      const x = trend.length > 1 ? index * step : width / 2;
      const y = height - (Math.max(0, Math.min(100, value)) / 100) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
