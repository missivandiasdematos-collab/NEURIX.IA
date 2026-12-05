import assert from "node:assert/strict";
import { test } from "node:test";
import { AiError } from "../src/server/ai/errors";
import { runWithFallback } from "../src/server/ai/router";
import { extractJson, parseAnalysis, repairTruncatedJson } from "../src/server/ai/schema";
import type { AiProvider, RoutePlanEntry } from "../src/server/ai/types";

const FULL = {
  decision: "COMPRA",
  confidence: 72,
  score_factors: ["estrutura_alinhada", "fluxo_dominante", "aceleracao"],
  score_penalties: ["desaceleracao"],
  summary: "Fluxo comprador domina com estrutura de fundos ascendentes.",
  reasons: [
    "Estrutura: fundos e topos mais altos.",
    "Fluxo: compradores percorrem mais distancia.",
    "Aceleracao: impulsos sucessivos com pavios curtos.",
    "Contexto: preco acima da media de 100.",
  ],
  risks: ["Chegada acelerada a resistencia pode retrair."],
  indicators: { trend: "alta", support: "1.0820", resistance: "1.0860", volatility: "media", pattern: "pullback" },
  quality_ok: true,
};
const FULL_TEXT = JSON.stringify(FULL, null, 2);

test("extractJson: JSON completo continua intacto", () => {
  assert.deepEqual(extractJson(FULL_TEXT), FULL);
});

test("extractJson: tolera cercas de codigo", () => {
  assert.deepEqual(extractJson("```json\n" + FULL_TEXT + "\n```"), FULL);
});

test("extractJson: sem objeto lanca PARSE claro", () => {
  assert.throws(
    () => extractJson("desculpe, nao posso analisar"),
    (err: unknown) => err instanceof AiError && err.code === "PARSE",
  );
});

test("repairTruncatedJson: corte no meio de reasons preserva decision/confidence/score", () => {
  const cut = FULL_TEXT.indexOf('"Contexto: preco acima');
  const truncated = FULL_TEXT.slice(0, cut);
  const parsed = parseAnalysis(truncated, "market");
  assert.equal(parsed.decision, "COMPRA");
  assert.equal(parsed.confidence, 72);
  assert.deepEqual(parsed.scoreFactors, ["estrutura_alinhada", "fluxo_dominante", "aceleracao"]);
  assert.ok(parsed.reasons.length >= 3);
});

test("repairTruncatedJson: corte dentro de indicators ainda salva a analise", () => {
  const cut = FULL_TEXT.indexOf('"resistance"');
  const parsed = parseAnalysis(FULL_TEXT.slice(0, cut), "market");
  assert.equal(parsed.decision, "COMPRA");
  assert.equal(parsed.confidence, 72);
  assert.equal(parsed.indicators?.trend, "alta");
});

test("repairTruncatedJson: corte no meio do summary mantem decision e confidence no objeto", () => {
  const cut = FULL_TEXT.indexOf("com estrutura de fundos");
  const obj = extractJson(FULL_TEXT.slice(0, cut)) as Record<string, unknown>;
  assert.equal(obj.decision, "COMPRA");
  assert.equal(obj.confidence, 72);
  // Sem texto completo, parseAnalysis rejeita (cai para fallback) — comportamento certo.
  assert.throws(() => parseAnalysis(FULL_TEXT.slice(0, cut), "market"));
});

test("repairTruncatedJson: corte antes de confidence NAO inventa analise (lanca p/ fallback)", () => {
  const cut = FULL_TEXT.indexOf('"confidence"');
  assert.throws(
    () => parseAnalysis(FULL_TEXT.slice(0, cut), "market"),
    (err: unknown) => err instanceof AiError && err.code === "PARSE",
  );
});

test("repairTruncatedJson: fragmento sem nenhum membro completo retorna null", () => {
  assert.equal(repairTruncatedJson('{"decision":"COM'), null);
  assert.equal(repairTruncatedJson("{"), null);
});

test("propriedade: truncar em QUALQUER ponto nunca quebra e nunca corrompe decision/confidence", () => {
  // Um campo so e garantidamente preservado depois da VIRGULA que o segue
  // (e o ponto seguro onde o reparo corta). Antes disso o corte pode descarta-lo.
  const decisionSafe = FULL_TEXT.indexOf(",", FULL_TEXT.indexOf('"COMPRA"')) + 1;
  const confidenceSafe = FULL_TEXT.indexOf(",", FULL_TEXT.indexOf("72")) + 1;
  for (let i = 1; i <= FULL_TEXT.length; i++) {
    const fragment = FULL_TEXT.slice(0, i);
    let value: unknown;
    try {
      value = extractJson(fragment);
    } catch (err) {
      // So pode falhar com PARSE (esperado em cortes muito cedo).
      assert.ok(err instanceof AiError && err.code === "PARSE", `corte ${i} lancou erro inesperado`);
      continue;
    }
    assert.ok(value && typeof value === "object", `corte ${i} retornou nao-objeto`);
    const obj = value as Record<string, unknown>;
    if (i > decisionSafe) {
      assert.equal(obj.decision, "COMPRA", `corte ${i} corrompeu decision`);
    }
    if (i > confidenceSafe) {
      assert.equal(obj.confidence, 72, `corte ${i} corrompeu confidence`);
    }
  }
});

function textProvider(name: AiProvider["name"], text: string): AiProvider {
  return {
    name,
    configured: true,
    defaultModel: `${name}-default`,
    timeoutMs: 1000,
    async call(input) {
      return { text, provider: name, model: input.model, ms: 1 };
    },
  };
}

const validateMarket = (text: string) => {
  parseAnalysis(text, "market");
};

test("router: JSON truncado do 1o provedor cai para o 2o (validate reprova)", async () => {
  const truncated = FULL_TEXT.slice(0, FULL_TEXT.indexOf('"confidence"')); // sem confidence
  const registry = [textProvider("openrouter", truncated), textProvider("google", FULL_TEXT)];
  const plan: RoutePlanEntry[] = [
    { provider: "openrouter", model: "qwen-x" },
    { provider: "google", model: "gemini-x" },
  ];
  const { result, attempts } = await runWithFallback(
    registry,
    plan,
    { system: "s", prompt: "p", validate: validateMarket },
    {} as NodeJS.ProcessEnv,
  );
  assert.equal(result.provider, "google");
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0]!.ok, false);
  assert.equal(attempts[1]!.ok, true);
});

test("router: reparo salva o 1o provedor quando o corte e tardio (sem fallback)", async () => {
  const lateCut = FULL_TEXT.slice(0, FULL_TEXT.indexOf('"resistance"'));
  const registry = [textProvider("openrouter", lateCut), textProvider("google", FULL_TEXT)];
  const plan: RoutePlanEntry[] = [
    { provider: "openrouter", model: "qwen-x" },
    { provider: "google", model: "gemini-x" },
  ];
  const { result, attempts } = await runWithFallback(
    registry,
    plan,
    { system: "s", prompt: "p", validate: validateMarket },
    {} as NodeJS.ProcessEnv,
  );
  assert.equal(result.provider, "openrouter");
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0]!.ok, true);
});

test("router: todos truncados sem reparo -> ALL_PROVIDERS_FAILED", async () => {
  const truncated = FULL_TEXT.slice(0, FULL_TEXT.indexOf('"confidence"'));
  const registry = [textProvider("openrouter", truncated), textProvider("google", truncated)];
  const plan: RoutePlanEntry[] = [
    { provider: "openrouter", model: "a" },
    { provider: "google", model: "b" },
  ];
  await assert.rejects(
    runWithFallback(registry, plan, { system: "s", prompt: "p", validate: validateMarket }, {} as NodeJS.ProcessEnv),
    (err: unknown) => err instanceof AiError && err.code === "ALL_PROVIDERS_FAILED" && err.attempts?.length === 2,
  );
});
