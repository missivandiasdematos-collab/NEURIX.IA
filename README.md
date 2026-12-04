# NEURYX.IA

Plataforma privada de **analise visual de graficos financeiros com IA**. O usuario envia um print (ou liga o modo Vision para capturar a tela), a imagem e analisada por modelos multimodais (Gemini, Groq, OpenRouter) atraves de um roteador com fallback, e uma **porta de decisao** conservadora decide se um sinal de `COMPRA`/`VENDA` pode ser exibido ou se fica em `NAO FAZER NADA`.

> ⚠️ Ferramenta de apoio a estudo. Nao e recomendacao financeira, nao executa operacoes e nao garante resultados.

## Arquitetura

```text
.
├── api/                      # Funcoes serverless (Vercel)
│   ├── auth.ts               # Gate de acesso: login por codigo, verificacao de token, status
│   ├── analyze.ts            # Analise multimodal com roteador de IA + porta de decisao
│   └── feedback.ts           # Feedback gain/loss -> memoria evolutiva
├── src/
│   ├── components/
│   │   ├── AccessGate.tsx    # Tela de codigo de acesso
│   │   └── deriv/DerivShell.tsx  # Dashboard: upload, Vision, resultado, historico
│   ├── lib/
│   │   ├── analysis-api.ts   # Cliente da API + preparo/reducao de imagem
│   │   └── memory.ts         # Historico local + estatisticas reais de precisao
│   └── server/
│       ├── access.ts         # SHA-256 dos codigos + tokens HMAC (ACCESS_SECRET)
│       ├── analysis-core.ts  # Validacao do payload + porta de decisao
│       ├── supabase.ts       # Memoria evolutiva opcional (REST, service role)
│       ├── vercel-runtime.ts # Handler universal (Request/Response <-> Node req/res)
│       └── ai/
│           ├── providers.ts  # Gemini (generateContent), Groq e OpenRouter (chat/completions)
│           ├── registry.ts   # Registro por env + plano de rota pelas preferencias de modelo
│           ├── router.ts     # Fallback com timeout por provedor e prazo total
│           ├── agents.ts     # Prompts do analista e do verificador
│           ├── schema.ts     # Parse/normalizacao do JSON da IA
│           ├── health.ts     # Status de provedores/memoria/demo (sem segredos)
│           ├── errors.ts / logger.ts / types.ts
├── supabase/migrations/      # Tabela neuryx_analyses (memoria evolutiva)
├── tests/                    # node:test + tsx (37 testes)
├── scripts/build.mjs         # Build Vite (dist na Vercel/CI)
├── vite.config.ts            # Base "/" + middleware que monta /api no dev
└── vercel.json               # Framework vite, output dist, maxDuration das funcoes
```

## Fluxo

1. **Gate de acesso** — o usuario digita um codigo privado. O servidor compara o SHA-256 do codigo com `PRIVATE_ACCESS_CODE_HASHES` e emite um token HMAC assinado com `ACCESS_SECRET` (validade 12h).
2. **Captura** — upload PNG/JPG/WEBP (validado e reduzido no navegador) ou quadro do modo Vision (`getDisplayMedia`), com carimbo de tempo.
3. **Analise** — `POST /api/analyze` envia a imagem ao primeiro modelo disponivel do plano de rota (`AI_VISION_MODEL_PREFERENCES`), com fallback automatico entre provedores, timeouts individuais e prazo total.
4. **Porta de decisao** — so libera `COMPRA`/`VENDA` quando: modo mercado, captura com menos de `ANALYSIS_MAX_AGE_MS` (75s), qualidade minima (640x360, score 50), confianca ≥ `DECISION_MIN_CONFIDENCE` (75) e verificador (se ligado) concordando. Caso contrario: `NAO FAZER NADA` com o motivo explicito.
5. **Feedback** — botoes Acertou/Errou alimentam a memoria evolutiva (Supabase quando configurado; historico local sempre). A precisao exibida e real, calculada dos feedbacks.

## Variaveis de ambiente

| Variavel | Funcao |
|---|---|
| `ACCESS_SECRET` | Segredo HMAC dos tokens de sessao (obrigatorio em producao) |
| `PRIVATE_ACCESS_CODE_HASHES` | Hashes SHA-256 dos codigos de acesso, separados por virgula |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | Provedor Google (Gemini) |
| `GROQ_API_KEY` | Provedor Groq |
| `OPENROUTER_API_KEY` | Provedor OpenRouter |
| `AI_VISION_MODEL_PREFERENCES` | Lista ordenada de modelos; `gemini*` → Google, com `/` ou `:free` → OpenRouter, demais → Groq |
| `AI_GOOGLE_TIMEOUT_MS` / `AI_GROQ_TIMEOUT_MS` / `AI_OPENROUTER_TIMEOUT_MS` | Timeout por provedor |
| `AI_MAX_PROVIDER_ATTEMPTS` | Maximo de tentativas por analise (padrao 3) |
| `AI_TOTAL_DEADLINE_MS` | Prazo total do roteador (padrao 50000) |
| `AI_ENABLE_VERIFIER` | `1` liga o agente verificador (segunda opiniao) |
| `ANALYSIS_MAX_AGE_MS` | Idade maxima da captura para liberar sinal (padrao 75000) |
| `DECISION_MIN_CONFIDENCE` | Confianca minima para liberar sinal (padrao 75) |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Memoria evolutiva server-side (opcional) |
| `AI_DEMO_MODE` | `1` = respostas simuladas e rotuladas, apenas fora de producao |

Gere o hash de um codigo de acesso:

```bash
node -e "console.log(require('crypto').createHash('sha256').update('SEU-CODIGO').digest('hex'))"
```

## Rodar localmente

```bash
npm install
cp .env.example .env.local   # preencha as chaves; sem chaves, use AI_DEMO_MODE=1
npm run dev                  # http://localhost:5173 (API montada no proprio Vite)
```

## Qualidade

```bash
npm run typecheck   # tsc estrito
npm test            # 37 testes: acesso, roteador, porta de decisao, modo geral, APIs
npm run build       # typecheck + build Vite -> dist
```

## Deploy (Vercel)

O projeto de producao e `neuryx-ia` (`https://neuryx-ia.vercel.app`), framework Vite, build `npm run build`, output `dist`. As funcoes em `api/` rodam como serverless Node. As variaveis acima ficam configuradas no painel da Vercel (escopo production).

## Memoria evolutiva (Supabase)

Aplique as migracoes em `supabase/migrations/` no seu projeto Supabase e configure `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`. Sem isso, o historico e a precisao ficam apenas no navegador (localStorage) e o app funciona normalmente.

## Seguranca e limites

- Codigos de acesso nunca trafegam em claro para armazenamento: so hashes SHA-256 no servidor.
- Tokens HMAC com expiracao; remover um hash revoga os tokens dele.
- Chaves de IA ficam somente no servidor; o cliente nunca as ve.
- Imagens sao enviadas diretamente ao provedor de IA e nao sao publicadas.
- A porta de decisao e conservadora por design: na duvida, `NAO FAZER NADA`.
- Nao ha integracao de execucao de ordens (Binance/Deriv) nesta versao.
