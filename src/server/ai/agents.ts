import type { AnalysisMode, ImageQuality, MarketContext } from "../../types.js";
import type { PromptBundle } from "./types.js";
import type { RawAiAnalysis } from "./schema.js";

const MARKET_SYSTEM = `Voce e o motor de analise visual do NEURYX.IA, um sistema privado de pre-validacao de graficos financeiros.
Regras inviolaveis:
1. Responda SOMENTE com um objeto JSON valido, sem texto fora do JSON e sem cercas de codigo.
2. Analise apenas o que esta visivel na imagem. Nunca invente candles, preco, indicador ou dado que nao aparece.
3. Se a imagem nao for um grafico financeiro legivel, use decision "NAO FAZER NADA", quality_ok false e explique.
4. confidence e um numero de 0 a 100 calibrado: seja conservador. Na duvida, prefira "NAO FAZER NADA".
5. Os textos devem estar em portugues do Brasil, curtos e objetivos.
Formato exato do JSON:
{
  "decision": "COMPRA" | "VENDA" | "NAO FAZER NADA",
  "confidence": number,
  "summary": "resumo em 1-2 frases",
  "reasons": ["3 a 6 observacoes visuais objetivas"],
  "risks": ["1 a 4 riscos ou limitacoes da leitura"],
  "indicators": { "trend": "...", "support": "...", "resistance": "...", "volatility": "...", "pattern": "..." },
  "quality_ok": true | false
}`;

const GENERAL_SYSTEM = `Voce e o motor de analise visual geral do NEURYX.IA.
Regras inviolaveis:
1. Responda SOMENTE com um objeto JSON valido, sem texto fora do JSON e sem cercas de codigo.
2. Descreva apenas o que esta visivel na imagem. Nunca invente informacao.
3. Este modo NAO gera sinal de mercado: decision deve ser sempre "NAO FAZER NADA".
4. Textos em portugues do Brasil, curtos e objetivos.
Formato exato do JSON:
{
  "decision": "NAO FAZER NADA",
  "confidence": number,
  "summary": "resumo em 1-2 frases do que a imagem mostra",
  "findings": ["3 a 6 observacoes objetivas"],
  "reasons": ["contexto adicional opcional"],
  "risks": ["limitacoes da leitura"],
  "quality_ok": true | false
}`;

export function buildAnalystPrompt(
  mode: AnalysisMode,
  market: MarketContext | null | undefined,
  quality: ImageQuality,
): PromptBundle {
  if (mode === "general") {
    return {
      system: GENERAL_SYSTEM,
      prompt: `Analise esta imagem em modo geral (fora de contexto de mercado).
Resolucao: ${quality.width}x${quality.height}. Qualidade estimada: ${quality.score}/100.
Descreva o que e visivel e entregue o JSON no formato definido.`,
    };
  }

  const context = market
    ? `Ativo em foco: ${market.asset} (${market.symbol}).${market.timeframe ? ` Timeframe informado: ${market.timeframe}.` : " Timeframe: detecte visualmente se possivel; se nao, nao invente."}`
    : "Ativo em foco: nao informado. Deduza pelo rotulo visivel do grafico; se nao houver, nao invente.";

  return {
    system: MARKET_SYSTEM,
    prompt: `${context}
Resolucao da captura: ${quality.width}x${quality.height}. Qualidade estimada: ${quality.score}/100.
Avalie tendencia, suportes, resistencias, volatilidade e padroes visiveis.
Entregue o JSON no formato definido, com decision conservadora.`,
  };
}

export function buildVerifierPrompt(analysis: RawAiAnalysis): PromptBundle {
  return {
    system: `Voce e o agente verificador do NEURYX.IA. Recebera a mesma imagem e a analise de outro modelo.
Sua funcao: conferir se a decisao e sustentada pelo que esta visivel. Seja rigoroso e conservador.
Responda SOMENTE com JSON valido: { "agree": true | false, "note": "justificativa curta em portugues" }.
Discorde se a decisao parecer fabricada, exagerada ou baseada em algo nao visivel.`,
    prompt: `Analise proposta:
${JSON.stringify({ decision: analysis.decision, confidence: analysis.confidence, summary: analysis.summary, reasons: analysis.reasons })}

A decisao acima e sustentada pela imagem? Responda o JSON.`,
  };
}
