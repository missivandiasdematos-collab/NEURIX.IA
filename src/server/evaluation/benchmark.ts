import { buildAnalystPrompt } from "../ai/agents.js";
import { parseCompleteAnalysis } from "../ai/schema.js";
import { computeScore } from "../analysis-core.js";
import type { AiImage, AiProvider, RoutePlanEntry } from "../ai/types.js";
import type { ImageQuality } from "../../types.js";

/** Apenas uma hipotese de estudo. Nunca e usada pelo endpoint de producao. */
export const SHADOW_CONTEXT = `\nESTUDO EXPERIMENTAL EM SOMBRA: descreva quando visivel a diferenca entre pullback e perda de forca, rompimento confirmado versus falso rompimento e exaustao apos impulso. Nao invente niveis ou indicadores. Use a mesma rubrica e o mesmo grafico unico. Estes conceitos sao hipoteses de estudo, nao garantias.`;

export interface BenchmarkCase {
  id: string;
  image: AiImage;
  quality: ImageQuality;
  asset?: string;
  timeframe?: string;
}
export interface BenchmarkResult {
  caseId: string;
  provider: string;
  model: string;
  variant: "atual" | "experimental";
  ok: boolean;
  ms: number;
  decision?: string;
  confidence?: number;
  score?: number;
  reasons?: string[];
  risks?: string[];
  error?: string;
}

/** Todos os modelos recebem a mesma imagem; sem fallback e sem side effects no app. */
export async function benchmarkCases(cases: BenchmarkCase[], registry: AiProvider[], plan: RoutePlanEntry[], includeShadow: boolean): Promise<BenchmarkResult[]> {
  const results: BenchmarkResult[] = [];
  for (const item of cases) {
    const context = item.asset ? { asset: item.asset, symbol: item.asset, timeframe: item.timeframe } : null;
    const prompt = buildAnalystPrompt("market", context, item.quality, "moderate");
    for (const route of plan) {
      const provider = registry.find((p) => p.name === route.provider && p.configured);
      if (!provider) continue;
      for (const variant of (includeShadow ? ["atual", "experimental"] : ["atual"]) as ("atual" | "experimental")[]) {
        const started = Date.now();
        try {
          const res = await provider.call({ ...prompt, system: prompt.system + (variant === "experimental" ? SHADOW_CONTEXT : ""), image: item.image, model: route.model, timeoutMs: provider.timeoutMs });
          const analysis = parseCompleteAnalysis(res.text, "market");
          results.push({ caseId: item.id, provider: route.provider, model: route.model, variant, ok: true, ms: Date.now() - started, decision: analysis.decision, confidence: analysis.confidence, score: computeScore(analysis.scoreFactors, analysis.scorePenalties).total, reasons: analysis.reasons, risks: analysis.risks });
        } catch (err) {
          results.push({ caseId: item.id, provider: route.provider, model: route.model, variant, ok: false, ms: Date.now() - started, error: (err instanceof Error ? err.message : "Erro desconhecido").slice(0, 200) });
        }
      }
    }
  }
  return results;
}
