import assert from "node:assert/strict";
import { test } from "node:test";
import { extractJson, normalizeDecision, parseAnalysis, parseVerifier } from "../src/server/ai/schema";
import { NEUTRAL_DECISION } from "../src/types";

test("extractJson tolera cercas de codigo e texto em volta", () => {
  const data = extractJson('```json\n{"decision":"COMPRA","confidence":80}\n```');
  assert.deepEqual(data, { decision: "COMPRA", confidence: 80 });
  assert.deepEqual(extractJson('Claro! Aqui vai: {"a":1} espero ter ajudado'), { a: 1 });
  assert.throws(() => extractJson("sem json aqui"));
});

test("normalizeDecision mapeia variantes em PT/EN e acentos", () => {
  assert.equal(normalizeDecision("BUY"), "COMPRA");
  assert.equal(normalizeDecision("call"), "COMPRA");
  assert.equal(normalizeDecision("SELL"), "VENDA");
  assert.equal(normalizeDecision("put"), "VENDA");
  assert.equal(normalizeDecision("NÃO FAZER NADA"), NEUTRAL_DECISION);
  assert.equal(normalizeDecision("nao_fazer_nada"), NEUTRAL_DECISION);
  assert.equal(normalizeDecision("HOLD"), NEUTRAL_DECISION);
  assert.equal(normalizeDecision("qualquer-coisa"), null);
  assert.equal(normalizeDecision(42), null);
});

test("parseAnalysis mercado: normaliza e clamp de confianca", () => {
  const parsed = parseAnalysis(
    JSON.stringify({
      decision: "buy",
      confidence: 140,
      summary: "Alta",
      reasons: ["r1", "r2"],
      risks: ["risco"],
      indicators: { trend: "alta", fake: "ignorado" },
      quality_ok: true,
    }),
    "market",
  );
  assert.equal(parsed.decision, "COMPRA");
  assert.equal(parsed.confidence, 100);
  assert.deepEqual(parsed.indicators, { trend: "alta" });
  assert.equal(parsed.quality_ok, true);
});

test("parseAnalysis geral: forca NAO FAZER NADA mesmo se a IA sugerir compra", () => {
  const parsed = parseAnalysis(
    JSON.stringify({
      decision: "COMPRA",
      confidence: 90,
      summary: "Foto de um gato",
      findings: ["gato laranja", "sofa azul"],
    }),
    "general",
  );
  assert.equal(parsed.decision, NEUTRAL_DECISION);
  assert.deepEqual(parsed.findings, ["gato laranja", "sofa azul"]);
});

test("parseAnalysis rejeita resposta sem decision (mercado) ou sem conteudo", () => {
  assert.throws(() => parseAnalysis(JSON.stringify({ confidence: 80, summary: "x" }), "market"));
  assert.throws(() => parseAnalysis(JSON.stringify({ decision: "COMPRA" }), "market"));
  assert.throws(() => parseAnalysis("{}", "market"));
});

test("parseVerifier le agree e note", () => {
  assert.deepEqual(parseVerifier('{"agree":true,"note":"confere"}'), { agree: true, note: "confere" });
  assert.equal(parseVerifier('{"agree":false}').agree, false);
});
