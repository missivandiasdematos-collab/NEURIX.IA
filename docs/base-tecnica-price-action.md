# Base técnica de price action (adotada do manual "Trader Brother")

Destilado do ebook de 83 páginas. Adotado como **base de conhecimento no prompt** do
analista (`src/server/ai/agents.ts`), NÃO como novas regras rígidas de entrada nem como
mudança na rubrica Jarvis v3 (que continua igual, para não piorar o que já dá WIN).

## Regra de ouro
Padrões de candle **só têm peso em zona-chave**: suporte, resistência, LTA/LTB ou ponto de
reversão. Padrão isolado, no meio do gráfico, **não é entrada**.

## Padrões de candle (reconhecimento)
- **Alta (em suporte/LTA):** engolfo de alta, harami de alta, martelo, martelo invertido,
  piercing, estrela da manhã, 3 soldados de alta.
- **Baixa (em resistência/LTB):** engolfo de baixa, harami de baixa, enforcado, estrela
  cadente, nuvem negra, estrela da noite, 3 soldados de baixa.
- **Doji:** indecisão; sozinho não gera entrada. Em zona-chave, aguardar a vela de força
  seguinte confirmando a reversão.
- **Pavio sozinho** nunca gera entrada; **engolfo** só vale em zona importante + confirmando o fluxo.
- **Candle de força** que toca resistência tende a retrair (venda); que toca suporte tende a
  respeitar (compra).

## Suporte / resistência / rompimento
- Suporte rompido vira resistência; resistência rompida vira suporte (**inversão de papel**).
- Rompimento só vale **confirmado** (preço segue além do nível). Cuidado com **falso rompimento**.
- **Pullback:** após rompimento forte, o preço volta a testar o nível rompido e segue a
  tendência — ponto de continuação.
- Força da zona aumenta com o número de toques.

## LTA / LTB
- **LTA:** linha que liga fundos ascendentes; funciona como suporte.
- **LTB:** linha que liga topos descendentes; funciona como resistência.
- Mais toques = tendência mais forte. Rompimento da linha sinaliza reversão.

## O que foi deliberadamente NÃO adotado
- **Multi-timeframe obrigatório** (âncora M15/H1 + entrada M1/M5): o usuário envia **um único
  print**. O prompt diz explicitamente para trabalhar com o único gráfico/timeframe visível e
  **não rebaixar o sinal** por falta de outro timeframe.
- Regras rígidas de "compre aqui / venda aqui" e timing de entrada específico.
- Novos pesos na rubrica (mantida a do Jarvis v3, estável).
- Volume/order flow (não aparece de forma confiável na tela).

> Fonte: manual do trader de opções binárias "Trader Brother" (PDF enviado pelo usuário).
> O foco do sinal continua sendo o gráfico; conta/saldo/demo/banca seguem ignorados.
