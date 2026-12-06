# Avaliação paralela de IA e estratégia

A estratégia ativa, as regras Jarvis e os provedores de produção **não são alterados** pelo experimento. O modo experimental é uma hipótese de interpretação de pullback, rompimento e exaustão, executada apenas no script local; não é um sinal para operar.

## Antes de executar

- Prepare um conjunto representativo de prints autorizados e sem dados pessoais. Cada arquivo é enviado a cada provedor/modelo configurado. Verifique as políticas e limites dos provedores.
- As chamadas usam créditos reais; `--shadow` duplica as chamadas. O script não é automático, não é uma API pública, não altera produção e não carrega chaves da Vercel. Exporte as chaves no **ambiente local** sem registrá-las no repositório.
- Uma chave pode estar configurada mas seu modelo não aceitar imagem ou estar indisponível. Falhas são registradas, não disfarçadas por fallback.
- Avaliação do mesmo print não é backtest nem comprova WIN. Nenhum dado futuro deve entrar no prompt. A avaliação humana deve ocorrer às cegas e usar critérios fixados antes do teste.

## Manifesto local

Crie `evaluation-data/manifest.json` (essa pasta não entra no Git):

```json
[
  {"id":"caso-01", "image":"print-01.png", "width":1280, "height":720},
  {"id":"caso-02", "image":"print-02.jpg", "width":1280, "height":720, "asset":"exemplo"}
]
```

Os caminhos das imagens são relativos ao manifesto; informe dimensões reais. Máximo de 30 prints, 2,9 MB por imagem. Configurações de `AI_VISION_MODEL_PREFERENCES` controlam o plano da mesma forma que o aplicativo; use um modelo de imagem por provedor e confirme a lista antes de gastar créditos.

```bash
npx tsx scripts/benchmark.ts evaluation-data/manifest.json --execute
npx tsx scripts/benchmark.ts evaluation-data/manifest.json --execute --shadow
```

O resultado JSON fica na pasta local ignorada pelo Git, sem guardar as imagens nele. Contém hashes para confirmar que se usou o mesmo arquivo, modelo, variante, decisão, confiança, nota, leitura, riscos, falhas e tempo. Resultados também podem conter informações do gráfico: trate-os como privados. A qualidade usada é uma estimativa fixa de 90 para manter igualdade; revise manualmente a legibilidade.

## Como decidir

1. Meça taxa de respostas completas, falhas e tempos por modelo. Revise se a leitura corresponde ao que é visível sem saber qual modelo produziu a resposta.
2. Compare atual e experimental nos **mesmos prints**, registre discordâncias e possíveis alucinações; não use o experimental para orientar operações.
3. Para avaliar resultados futuros, registre os resultados de maneira consistente, inclusive não operados, e reserve uma parte cronológica sem uso no ajuste. Reporte amostra e incerteza, não só a taxa de acerto; considere custos e payout aplicáveis. Não selecione a melhor estratégia por poucos WINs.
4. Só proponha mudança na estratégia ativa depois de análise e aprovação. Confiança de IA não é chance de WIN calibrada.

Referência sobre riscos de seleção excessiva e teste fora da amostra: https://link.springer.com/article/10.1007/s11408-023-00433-2. Pesquisa sobre ações em frequência diária não prova eficácia em opções binárias ou nos prints aqui usados.
