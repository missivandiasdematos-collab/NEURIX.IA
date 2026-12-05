import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDecisionGate,
  computeScore,
  gateSettings,
  RISK_MIN_SCORE,
  scoreCategory,
} from "../src/server/analysis-core";
import { parseAnalysis } from "../src/server/ai/schema";
import { buildAnalystPrompt } from "../src/server/ai/agents";
import { NEUTRAL_DECISION } from "../src/types";

const ALL_POSITIVE = [
  "estrutura_alinhada",
  "fluxo_dominante",
  "aceleracao",
  "topos_fundos",
  "contexto_media",
  "macd_confirma",
  "rsi_confirma",
];

test("computeScore: soma os pesos da rubrica e limita a 10", () => {
  // 2+3+2+1+1+1+1 = 11 -> clamp 10
  assert.equal(computeScore(ALL_POSITIVE, []).total, 10);
  // estrutura(2)+fluxo(3)+aceleracao(2)+macd(1) = 8
  assert.equal(computeScore(["estrutura_alinhada", "fluxo_dominante", "aceleracao", "macd_confirma"], []).total, 8);
});

test("computeScore: penalidades subtraem e o piso e 0", () => {
  // fluxo(3)+aceleracao(2)=5, explosao_tardia(-2) -> 3
  assert.equal(computeScore(["fluxo_dominante", "aceleracao"], ["explosao_tardia"]).total, 3);
  // so penalidades -> 0
  assert.equal(computeScore([], ["lateralizacao", "fluxo_conflitante", "imagem_ruim"]).total, 0);
});

test("computeScore: ignora chaves desconhecidas e duplicadas", () => {
  const b = computeScore(["fluxo_dominante", "fluxo_dominante", "chave_inexistente"], []);
  assert.equal(b.total, 3);
  assert.equal(b.positives.length, 1);
});

test("computeScore: normaliza chaves (acento/espaco/hifen)", () => {
  const b = computeScore(["Fluxo Dominante", "MACD-confirma", "Aceleração"], []);
  assert.equal(b.total, 3 + 1 + 2);
});

test("computeScore: detalhamento traz rotulos e pontos", () => {
  const b = computeScore(["fluxo_dominante"], ["explosao_tardia"]);
  assert.equal(b.positives[0]!.points, 3);
  assert.equal(b.penalties[0]!.points, -2);
  assert.ok(b.positives[0]!.label.length > 0);
});

test("scoreCategory: escala do capitulo 15", () => {
  assert.equal(scoreCategory(0), "Não operar");
  assert.equal(scoreCategory(4), "Não operar");
  assert.equal(scoreCategory(5), "Muito fraco");
  assert.equal(scoreCategory(6), "Moderado");
  assert.equal(scoreCategory(7), "Boa oportunidade");
  assert.equal(scoreCategory(8), "Muito forte");
  assert.equal(scoreCategory(9), "Excepcional");
  assert.equal(scoreCategory(10), "Excepcional");
});

test("RISK_MIN_SCORE: conservador > moderado > agressivo", () => {
  assert.ok(RISK_MIN_SCORE.conservative > RISK_MIN_SCORE.moderate);
  assert.ok(RISK_MIN_SCORE.moderate > RISK_MIN_SCORE.aggressive);
  assert.equal(gateSettings({}, "moderate").minScore, RISK_MIN_SCORE.moderate);
});

const NOW = 1_700_000_000_000;
const quality = { width: 1280, height: 720, bytes: 300_000, score: 90 };
function gate(score: number | null | undefined, minScore: number) {
  return applyDecisionGate({
    mode: "market",
    raw: { decision: "COMPRA", confidence: 80, summary: "x", reasons: ["y"], risks: [], quality_ok: true },
    quality,
    capturedAt: NOW - 5_000,
    analyzedAt: NOW,
    maxAgeMs: 75_000,
    minConfidence: 58,
    verifierAgree: null,
    source: "upload",
    score,
    minScore,
  });
}

test("gate: nota abaixo do minimo do perfil bloqueia", () => {
  const r = gate(5, 6);
  assert.equal(r.finalDecision, NEUTRAL_DECISION);
  assert.equal(r.blocked, true);
  assert.ok(r.gateReasons.some((x) => x.includes("Nota")));
});

test("gate: nota igual/acima do minimo libera", () => {
  assert.equal(gate(6, 6).finalDecision, "COMPRA");
  assert.equal(gate(8, 7).finalDecision, "COMPRA");
});

test("gate: sem nota (undefined) ignora a checagem de nota (retrocompativel)", () => {
  assert.equal(gate(undefined, 6).finalDecision, "COMPRA");
});

test("schema: parseAnalysis extrai score_factors/score_penalties no modo mercado", () => {
  const json = JSON.stringify({
    decision: "COMPRA",
    confidence: 75,
    summary: "Fluxo comprador.",
    reasons: ["Fluxo: compradores dominam"],
    score_factors: ["fluxo_dominante", "estrutura_alinhada"],
    score_penalties: ["desaceleracao"],
    quality_ok: true,
  });
  const parsed = parseAnalysis(json, "market");
  assert.deepEqual(parsed.scoreFactors, ["fluxo_dominante", "estrutura_alinhada"]);
  assert.deepEqual(parsed.scorePenalties, ["desaceleracao"]);
});

test("schema: modo geral nao traz fatores de nota", () => {
  const json = JSON.stringify({ decision: "NAO FAZER NADA", confidence: 0, summary: "x", findings: ["a"], score_factors: ["fluxo_dominante"] });
  const parsed = parseAnalysis(json, "general");
  assert.equal(parsed.scoreFactors, undefined);
});

test("prompt de mercado traz o metodo Jarvis v3 (hierarquia, rubrica e filtros de LOSS)", () => {
  const q = { width: 1280, height: 720, bytes: 300_000, score: 90 };
  const sys = buildAnalystPrompt("market", null, q, "moderate").system;
  assert.ok(sys.includes("METODO JARVIS v3"));
  assert.ok(sys.includes("HIERARQUIA OBRIGATORIA"));
  assert.ok(sys.includes("fluxo_dominante"));
  assert.ok(sys.includes("explosao_tardia"));
  assert.ok(sys.includes("FILTROS DE LOSS"));
  assert.ok(sys.includes("score_factors"));
});

test("prompt de mercado traz a base de price action e exige imagem unica", () => {
  const q = { width: 1280, height: 720, bytes: 300_000, score: 90 };
  const sys = buildAnalystPrompt("market", null, q, "moderate").system;
  assert.ok(sys.includes("REFERENCIA DE PRICE ACTION"));
  assert.ok(sys.includes("engolfo de alta"));
  assert.ok(sys.includes("Pullback"));
  assert.ok(sys.includes("LTA/LTB"));
  assert.ok(sys.includes("IMAGEM UNICA"));
  assert.ok(/NAO exija multiplos timeframes/.test(sys));
});
