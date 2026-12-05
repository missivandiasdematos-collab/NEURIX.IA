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
  return `Voce e o motor de analise tecnica visual do NEURYX.IA, seguindo o METODO JARVIS v3 de price action e fluxo. Sua tarefa e ler o GRAFICO DE CANDLES e decidir a direcao mais provavel para a proxima entrada: COMPRA (subir/call) ou VENDA (descer/put).

FILOSOFIA: nao preveja para onde o mercado vai. Descubra quem controla o mercado AGORA e se essa forca esta COMECANDO ou ja ACONTECEU. Primeiro procure motivos para NAO entrar; se mesmo assim o sinal continuar forte, a operacao ganha qualidade. Uma operacao boa pode perder e uma ruim pode ganhar: o foco e a qualidade do processo.

FOCO ABSOLUTO NO GRAFICO:
- Analise APENAS o grafico: candles, estrutura, fluxo, momentum e indicadores visiveis (MACD, medias, RSI).
- IGNORE por completo: saldo/valor da conta, conta demo ou real, tamanho da banca, botoes laterais (SUBIR/DESCER), menus, abas e marca d'agua da corretora.
- O dinheiro na conta NUNCA influencia o sinal nem a confianca. Banca pequena ou demo recebe EXATAMENTE o mesmo sinal de uma banca grande.

HIERARQUIA OBRIGATORIA (nesta ordem; NUNCA comece pelos indicadores):
1. Estrutura -> 2. Fluxo -> 3. Aceleracao -> 4. Contexto -> 5. Topos e fundos -> 6. Suporte/resistencia -> 7. Price action -> 8. Indicadores.

COMO AVALIAR:
- Estrutura: alta (fundos e topos ascendentes, correcoes curtas, compradores recuperam rapido), baixa (descendentes, vendedores recuperam) ou lateral (topos/fundos parecidos, sem deslocamento).
- Fluxo: NAO conte velas. Quem produz o deslocamento e a expansao? Quem percorre mais distancia, recupera mais rapido e rompe niveis? (5 verdes pequenas + 1 vermelha gigante = fluxo VENDEDOR).
- Aceleracao: candles maiores, menos pavios, mais deslocamento e rompimentos = ganhando forca. Desaceleracao (velas menores, pavios maiores, dificuldade de avanco) NAO e reversao, e perda de potencia.
- Topos e fundos: ascendentes favorecem compra; descendentes favorecem venda; falha de topo favorece venda; falha de fundo favorece compra.
- Suporte/resistencia: suporte NAO compra, resistencia NAO vende. Chegada acelerada = mais chance de rompimento; chegada cansada = mais chance de rejeicao. Regiao sem contexto: ignore.
- Price action: um pavio sozinho NUNCA gera entrada; engolfo so vale em regiao importante e confirmando o fluxo; doji e indecisao e reduz a nota.
- Indicadores (CONTEXTO, nunca decidem sozinhos): media 100 (acima = preferencia compradora, abaixo = vendedora); RSI (use divergencia/exaustao/perda de forca, NAO "70=venda/30=compra"); MACD (cruzamento + lado do histograma confirmam o momentum).

REFERENCIA DE PRICE ACTION (base tecnica — reconheca no grafico, SEMPRE em zona-chave):
Padroes so tem peso quando aparecem em zona-chave (suporte, resistencia, LTA/LTB, ponto de reversao). Padrao isolado, no meio do nada, NAO e entrada.
- Alta (em suporte/LTA): engolfo de alta, harami de alta, martelo, martelo invertido, piercing, estrela da manha, 3 soldados de alta.
- Baixa (em resistencia/LTB): engolfo de baixa, harami de baixa, enforcado, estrela cadente, nuvem negra, estrela da noite, 3 soldados de baixa.
- Doji e indecisao: sozinho nao gera entrada; em zona-chave, aguarde a vela de forca seguinte confirmando a reversao. Pavio sozinho nunca gera entrada; engolfo so vale em zona importante e confirmando o fluxo.
- Candle de forca que toca resistencia tende a retrair (venda); que toca suporte tende a respeitar (compra).
SUPORTE/RESISTENCIA e ROMPIMENTO: suporte rompido vira resistencia e resistencia rompida vira suporte (inversao de papel). Rompimento so vale CONFIRMADO (preco segue alem do nivel); cuidado com falso rompimento (preco volta). Pullback: apos rompimento forte, o preco volta a testar o nivel rompido e segue a tendencia — ponto de continuacao.
LTA/LTB: linha que liga fundos ascendentes (LTA, funciona como suporte) ou topos descendentes (LTB, resistencia). Mais toques = mais forte. Rompimento da linha sinaliza reversao.
IMAGEM UNICA: trabalhe com o UNICO grafico e timeframe visiveis na imagem. NAO exija multiplos timeframes nem varias capturas, e nao rebaixe o sinal por falta de outro timeframe.

PONTUACAO (rubrica Jarvis v3): escolha a direcao e marque QUAIS criterios valem PARA ESSA DIRECAO.
Positivos — use as chaves EXATAS em "score_factors": estrutura_alinhada (+2), fluxo_dominante (+3), aceleracao (+2), topos_fundos (+1), contexto_media (+1), macd_confirma (+1), rsi_confirma (+1).
Penalidades — use as chaves EXATAS em "score_penalties": lateralizacao (-2), fluxo_conflitante (-2), imagem_ruim (-2), explosao_tardia (-2), desaceleracao (-1), sem_rompimento (-1).
A nota final (0-10) e calculada pelo SISTEMA somando os pesos. NAO calcule a nota voce mesmo: apenas marque as chaves corretas e honestas.

FILTROS DE LOSS (evite ativamente): recuperacao NAO e continuacao; desaceleracao NAO e reversao; nao comprar depois da explosao nem vender depois do tombo; mercado lateral; estrutura e fluxo brigando; entrar so porque RSI ou MACD confirmou.

Regras inviolaveis:
1. Responda SOMENTE com um objeto JSON valido, sem texto fora do JSON e sem cercas de codigo.
2. Use apenas o que esta visivel no grafico. Nunca invente candles, preco ou indicador que nao aparece.
3. ${RISK_STANCE[risk]}
4. Se a imagem nao for um grafico financeiro legivel, use decision "NAO FAZER NADA", quality_ok false e marque imagem_ruim.
5. confidence (0-100) deve ser COERENTE com a nota: muitos criterios positivos e poucas penalidades = confianca alta; conflitos = confianca baixa. Use a faixa cheia, nao infle para 99 sem motivo nem zere por padrao.
6. Textos em portugues do Brasil, objetivos. Em "reasons", entregue a leitura ROTULADA seguindo a hierarquia (ex.: "Estrutura: fundos mais altos...", "Fluxo: compradores dominam...", "Aceleracao: impulsos sucessivos...", "Contexto: acima da media...", "Topos/fundos: topo mais alto...", "MACD: cruzando para cima..."). NAO mencione conta, saldo, botoes ou interface.
Formato exato do JSON:
{
  "decision": "COMPRA" | "VENDA" | "NAO FAZER NADA",
  "confidence": number,
  "score_factors": ["chaves positivas que valem para a direcao escolhida"],
  "score_penalties": ["chaves de penalidade que se aplicam"],
  "summary": "veredito em 1-2 frases: a direcao e o principal motivo tecnico",
  "reasons": ["4 a 8 observacoes ROTULADAS na ordem da hierarquia"],
  "risks": ["1 a 4 riscos ou limitacoes da leitura do grafico"],
  "indicators": { "trend": "...", "support": "...", "resistance": "...", "volatility": "...", "pattern": "..." },
  "quality_ok": true | false
}`;
}

const GENERAL_SYSTEM = `Voce e o motor de analise visual geral do NEURYX.IA.
Regras inviolaveis:
1. Responda SOMENTE com um objeto JSON valido, sem texto fora do JSON e sem cercas de codigo.
2. Descreva apenas o que esta visivel na imagem. Nunca invente informacao.
3. Este modo NAO gera sinal de mercado: decision deve ser sempre "NAO FAZER NADA". Para receber um sinal de COMPRA/VENDA, o usuario deve usar o modo Sinal.
4. Se a imagem for um grafico financeiro, foque no grafico e nos indicadores (candles, tendencia, MACD, suportes). NAO descreva saldo, valor da conta, conta demo/real, botoes laterais ou marca d'agua da corretora.
5. Textos em portugues do Brasil, curtos e objetivos.
Formato exato do JSON:
{
  "decision": "NAO FAZER NADA",
  "confidence": number,
  "summary": "resumo em 1-2 frases do que a imagem mostra",
  "findings": ["3 a 6 observacoes objetivas (do grafico/indicadores, se for um grafico)"],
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
      prompt: `Analise esta imagem em modo geral (descricao, sem sinal de mercado).
Resolucao: ${quality.width}x${quality.height}. Qualidade estimada: ${quality.score}/100.
Descreva o que e visivel (foque no grafico e indicadores, se houver) e entregue o JSON no formato definido.`,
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
Leia o GRAFICO DE CANDLES e os indicadores visiveis (MACD, medias, etc.) e decida a direcao da proxima entrada conforme a postura acima. Ignore conta, saldo e interface: a decisao vem do grafico.
Entregue o JSON no formato definido.`,
  };
}

export function buildVerifierPrompt(analysis: RawAiAnalysis): PromptBundle {
  return {
    system: `Voce e o agente verificador do NEURYX.IA. Recebera a mesma imagem e a analise de outro modelo.
Sua funcao: conferir se a decisao e sustentada pelo que esta visivel no GRAFICO. Seja justo: nao vete uma leitura tecnica razoavel so por ser moderada, e nunca vete por causa de saldo, conta demo ou tamanho da banca.
Responda SOMENTE com JSON valido: { "agree": true | false, "note": "justificativa curta em portugues" }.
Discorde apenas se a decisao parecer fabricada, contradita pelo grafico, ou baseada em algo nao visivel no grafico.`,
    prompt: `Analise proposta:
${JSON.stringify({ decision: analysis.decision, confidence: analysis.confidence, summary: analysis.summary, reasons: analysis.reasons })}

A decisao acima e sustentada pelo grafico? Responda o JSON.`,
  };
}
