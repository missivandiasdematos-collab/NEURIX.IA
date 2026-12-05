# Briefing para extrair o conhecimento da outra IA (Jarvis)

Objetivo: pedir à outra IA que despeje, de forma **estruturada e reutilizável**, toda a
metodologia dela de análise de gráfico — para eu (NEURYX) implementar como regras no motor
de decisão, no prompt e na rubrica de nota. Quanto mais **concreto** (limiares, pesos,
condições), melhor.

---

## Como usar (para você)

1. Copie o **PROMPT MESTRE** abaixo e cole na outra IA.
2. Se ela responder bem, cole a **LISTA DE PEDIDOS** (pode ser tudo de uma vez, ou em blocos).
3. Copie a resposta dela e me mande aqui. Eu converto em regras do nosso sistema.
4. **Plano acabando?** Mande primeiro os itens **1 a 6** da lista (são os que mais melhoram
   o sinal). Depois, se der, os itens 7 a 14.

---

## PROMPT MESTRE (copiar e colar na outra IA)

> Você é um analista experiente de price action, fluxo e análise técnica visual de gráficos
> (candles + MACD), com muito conhecimento acumulado de acertos e erros em opções binárias /
> trading de curto prazo. Estou construindo o meu próprio motor de análise visual de gráficos
> e quero aprender a SUA metodologia completa para implementar como regras claras.
>
> Por favor, explique o seu método de forma **explícita, concreta e reutilizável**, como se
> estivesse escrevendo o manual de outro analista. Não dê apenas uma análise de um gráfico:
> me dê as **regras gerais** que você usa em qualquer gráfico.
>
> Sempre que possível, seja específico: diga **limiares** (ex.: "confiança mínima X",
> "nota sobe quando Y"), **pesos** (o que pesa mais), **condições objetivas** (o que precisa
> estar visível) e **exemplos**. Evite respostas vagas.
>
> Organize a resposta nestes blocos, nesta ordem:
>
> **A) Checklist de decisão** — quais fatores você olha, como avalia cada um, e o peso de cada.
> **B) Rubrica de nota (0 a 10)** — como calcula a nota: o que soma ponto, o que tira ponto, e
>    como a nota vira ação. Se puder, entregue esta rubrica em **JSON** (critério, pontos,
>    condição para pontuar).
> **C) Regras de ação** — quando exatamente você dá COMPRA, quando dá VENDA, e quando fica de
>    fora (NAO FAZER NADA). Inclua os limiares de confiança.
> **D) Filtros de LOSS** — os padrões que mais causaram erro no seu histórico e como você
>    filtra/evita cada um.
> **E) Aprendizados acumulados** — as "lições" que você aplica hoje e que não aplicava no
>    começo (regras de experiência).
> **F) Timing de entrada e expiração** — como escolhe o horário/candle de entrada e o tempo de
>    expiração recomendado por timeframe (M1, M5, M15...).
> **G) Especificidades por ativo/mercado** — diferenças entre forex, ETF, cripto, OTC, e por
>    sessão/horário.
> **H) 3 exemplos anotados** — descreva 3 gráficos (texto) e mostre o raciocínio completo até
>    o sinal e a nota, incluindo 1 exemplo de "ficar de fora".
> **I) Formato de saída** — a estrutura exata que você usa no veredito (campos e ordem).
>
> Pode responder em português do Brasil. Se for longo, responda em partes, mas mantenha os
> blocos rotulados (A, B, C...). Priorize os blocos A, B, C, D, E se precisar resumir.

---

## LISTA DE PEDIDOS (detalhamento — cole depois do prompt mestre)

### Prioridade alta (mais impacto no sinal)

1. **Checklist de decisão completo.** Quais fatores entram (estrutura, fluxo, aceleração,
   MACD, topos/fundos, price action, suporte/resistência, contexto). Para cada um: o que
   exatamente você procura no gráfico e como decide se está "a favor" ou "contra".

2. **Rubrica de nota (0–10) em JSON.** Liste cada critério, quantos pontos vale, e a condição
   objetiva para pontuar. Exemplo de formato:
   ```json
   {
     "criterios": [
       { "nome": "Fluxo comprador dominante", "pontos": 2, "condicao": "ultimos 3+ candles empurram para cima e correcoes sao devolvidas rapido" },
       { "nome": "MACD confirma", "pontos": 1, "condicao": "linha principal cruza para cima e histograma cresce" }
     ],
     "penalidades": [
       { "nome": "Explosao tardia", "pontos": -2, "condicao": "uma vela gigante ja concluida antes da entrada" }
     ],
     "nota_para_acao": { ">=8": "sinal forte", "6-7": "sinal moderado", "<6": "ficar de fora" }
   }
   ```

3. **Regras de COMPRA vs VENDA vs ficar de fora.** As condições objetivas de cada decisão, e o
   limiar de confiança mínima para emitir sinal. O que faz você NÃO dar sinal mesmo com
   direção aparente.

4. **Leitura de FLUXO ("quem domina AGORA").** Como você decide, candle a candle, se compradores
   ou vendedores dominam: tamanho/corpo das velas, pavios, velocidade das correções, novas
   mínimas/máximas, quem está perdendo controle.

5. **Filtros de LOSS.** Os 5–10 padrões que mais te fizeram errar, e a regra de filtro para
   cada um (ex.: "não entrar depois de vela gigante", "não comprar contra tendência maior",
   "cuidado com compressão/range", "evitar fim de sessão").

6. **Aprendizados acumulados.** As lições de experiência que você aplica hoje (as que aparecem
   como "Aprendizados Aplicados" no seu veredito). Liste como regras curtas e acionáveis.

### Prioridade média

7. **Estrutura e topos/fundos.** Como identifica fundo/topo mais alto/baixo, quebra de
   estrutura, e quando a estrutura "vira" compradora ou vendedora. Quantos candles confirma.

8. **Aceleração / continuação.** Como diferencia movimento saudável em desenvolvimento
   (impulsos sucessivos) de explosão tardia arriscada. Sinais visuais de cada caso.

9. **MACD a fundo.** Configuração que usa (12,26,9?), o que conta como confirmação real,
   cruzamento vs histograma vs divergência, e quanto pesa na decisão (confirma, não manda).

10. **Price action e padrões de candle.** Quais padrões você mais valoriza (engolfo, martelo,
    doji, estrela, pin bar...), em que contexto cada um vale, e como pesa.

11. **Suporte/resistência, rompimentos e pullbacks.** Como traça os níveis visualmente, como
    diferencia rompimento real de falso, e como opera pullback.

### Prioridade complementar

12. **Timing de entrada e expiração.** Como escolhe o candle/horário de entrada e o tempo de
    expiração por timeframe (M1/M5/M15). Regra de "entrada no próximo candle" vs "aguardar".

13. **Especificidades por ativo e sessão.** Diferenças forex vs ETF vs cripto vs OTC; ruído de
    ETF; melhores/piores horários; volatilidade por sessão; cuidado com notícias.

14. **Calibragem de confiança e categorias.** Como converte confluência em confiança (0–100) e
    o que significam as categorias (ex.: "Forte Moderada"). Faixas e rótulos.

15. **3 exemplos anotados** (1 COMPRA, 1 VENDA, 1 ficar de fora) com o raciocínio completo.

16. **Formato de saída** exato do seu veredito (campos, ordem, emojis/rótulos), para eu espelhar.

---

## Formato de resposta ideal (peça isto a ela)

- Regras **numeradas e objetivas**, com limiares e pesos.
- A **rubrica de nota em JSON** (bloco B) — é o que eu implemento direto.
- **Filtros de LOSS** como lista de "se X, então não entrar / reduzir nota".
- **Aprendizados** como regras curtas ("não fazer Y porque Z").
- Exemplos concretos (mesmo que em texto, sem imagem).

---

## O que eu (NEURYX) faço com as respostas

- **Rubrica de nota** → implemento um cálculo de score 0–10 e mostro no resultado (como o Jarvis).
- **Checklist + pesos** → ajusto o prompt do analista (`agents.ts`) para seguir a mesma ordem
  e critérios, com reasons rotuladas.
- **Regras de ação + limiares** → ajusto a porta de decisão (`analysis-core.ts`) por perfil de
  risco (conservador/moderado/agressivo).
- **Filtros de LOSS** → adiciono bloqueios/redução de confiança no gate para os padrões que
  mais causam erro.
- **Aprendizados** → viram regras fixas no prompt.
- **Timing/expiração** → posso mostrar sugestão de entrada/expiração por timeframe.
- **Formato de saída** → espelho a estrutura do veredito para ficar familiar.
- Tudo com **testes** antes de publicar, e deploy no mesmo endereço.

> Observação: o foco continua sendo **o gráfico**. Conta, saldo, demo/real e tamanho da banca
> seguem ignorados — nada disso entra no sinal.
