import type { AnalysisMode, ImageQuality, MarketContext, RiskProfile } from "../../types.js";
import type { PromptBundle } from "./types.js";
import type { RawAiAnalysis } from "./schema.js";

const RISK_STANCE: Record<RiskProfile, string> = {
  conservative:
    "Postura CONSERVADORA: so emita COMPRA/VENDA quando houver confluencia clara de pelo menos 2 fatores (tendencia + momentum + localizacao). Em conflito real, prefira NAO FAZER NADA.",
  moderate:
    "Postura MODERADA: quando houver uma leitura tecnica razoavel (tendencia OU momentum OU confluencia de 2 fatores), emita COMPRA/VENDA. Reserve NAO FAZER NADA para grafico ilegivel ou sinais claramente contraditorios. NAO fique em cima do muro por padrao: na maioria dos graficos ha uma direcao mais provavel.",
  aggressive:
    "Postura AGRESSIVA: em quase todo grafico legivel existe uma direcao dominante. Escolha COMPRA ou VENDA pela leitura mais provavel, mesmo com confluencia parcial. Use NAO FAZER NADA apenas se o grafico estiver ilegivel ou totalmente lateral, sem nenhuma inclinacao.",
};

const RISK_LABEL: Record<RiskProfile, string> = {
  conservative: "conservador",
  moderate: "moderado",
  aggressive: "agressivo",
};

function marketSystem(risk: RiskProfile): string {
  return `Voce e o motor de analise tecnica visual do NEURYX.IA. Sua tarefa PRINCIPAL e ler o GRAFICO DE CANDLES e decidir a direcao mais provavel para a proxima entrada: COMPRA (subir/call) ou VENDA (descer/put).
Priorize a leitura tecnica do grafico — e ela que decide o sinal:
- Tendencia e estrutura dos candles: topos/fundos ascendentes ou descendentes, inclinacao, forca/tamanho das velas, pavios e rejeicoes.
- Momentum e indicadores visiveis: MACD (cruzamento das linhas e lado do histograma), medias moveis, RSI/estocastico se aparecerem.
- Suporte e resistencia, rompimentos, pullbacks e padroes de candle (engolfo, martelo, doji, estrela, etc.).
- Confluencia: tendencia + momentum + posicao em suporte/resistencia apontando para o mesmo lado.
Regras inviolaveis:
1. Responda SOMENTE com um objeto JSON valido, sem texto fora do JSON e sem cercas de codigo.
2. Use apenas o que esta visivel. Nunca invente candles, preco ou indicador que nao aparece.
3. ${RISK_STANCE[risk]}
4. Se a imagem nao for um grafico financeiro legivel, use decision "NAO FAZER NADA" e quality_ok false.
5. confidence (0-100) e sua confianca real na direcao escolhida, calibrada pela confluencia. Use a faixa cheia: ~55-70 para leitura razoavel, ~75-90 para confluencia forte. Nao infle para 99 sem motivo, nem zere por padrao.
6. Textos em portugues do Brasil, curtos e objetivos. Pode manter observacoes do que ve na tela (conta, indicadores, painel), mas a DECISAO deve vir da leitura tecnica do grafico — nao do saldo, dos botoes ou do menu.
Formato exato do JSON:
{
  "decision": "COMPRA" | "VENDA" | "NAO FAZER NADA",
  "confidence": number,
  "summary": "resumo em 1-2 frases com a direcao e o porque",
  "reasons": ["3 a 6 observacoes tecnicas objetivas do grafico"],
  "risks": ["1 a 4 riscos ou limitacoes da leitura"],
  "indicators": { "trend": "...", "support": "...", "resistance": "...", "volatility": "...", "pattern": "..." },
  "quality_ok": true | false
}`;
}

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
  risk: RiskProfile = "moderate",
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
    : "Ativo em foco: nao informado. Deduza pelo rotulo visivel do grafico (ex.: NZD/CHF, EUR/USD, BTC); se nao houver, nao invente.";

  return {
    system: marketSystem(risk),
    prompt: `${context}
Resolucao da captura: ${quality.width}x${quality.height}. Qualidade estimada: ${quality.score}/100.
Perfil de risco: ${RISK_LABEL[risk]}.
Leia o grafico de candles e os indicadores visiveis (MACD, medias, etc.) e decida a direcao da proxima entrada conforme a postura acima.
Entregue o JSON no formato definido.`,
  };
}

export function buildVerifierPrompt(analysis: RawAiAnalysis): PromptBundle {
  return {
    system: `Voce e o agente verificador do NEURYX.IA. Recebera a mesma imagem e a analise de outro modelo.
Sua funcao: conferir se a decisao e sustentada pelo que esta visivel no grafico. Seja justo: nao vete uma leitura tecnica razoavel so por ser moderada.
Responda SOMENTE com JSON valido: { "agree": true | false, "note": "justificativa curta em portugues" }.
Discorde apenas se a decisao parecer fabricada, contradita pelo grafico, ou baseada em algo nao visivel.`,
    prompt: `Analise proposta:
${JSON.stringify({ decision: analysis.decision, confidence: analysis.confidence, summary: analysis.summary, reasons: analysis.reasons })}

A decisao acima e sustentada pelo grafico? Responda o JSON.`,
  };
}
