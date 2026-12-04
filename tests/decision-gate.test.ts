import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDecisionGate, validateAnalyzeRequest } from "../src/server/analysis-core";
import type { RawAiAnalysis } from "../src/server/ai/schema";
import { NEUTRAL_DECISION } from "../src/types";

const NOW = 1_700_000_000_000;

function raw(overrides: Partial<RawAiAnalysis> = {}): RawAiAnalysis {
  return {
    decision: "COMPRA",
    confidence: 88,
    summary: "Tendencia de alta clara.",
    reasons: ["Topos ascendentes"],
    risks: ["Volume nao visivel"],
    quality_ok: true,
    ...overrides,
  };
}

const quality = { width: 1280, height: 720, bytes: 300_000, score: 90 };

function gate(overrides: Record<string, unknown> = {}) {
  return applyDecisionGate({
    mode: "market",
    raw: raw(),
    quality,
    capturedAt: NOW - 20_000,
    analyzedAt: NOW,
    maxAgeMs: 75_000,
    minConfidence: 75,
    verifierAgree: null,
    ...overrides,
  } as Parameters<typeof applyDecisionGate>[0]);
}

test("sinal passa quando tudo esta dentro dos limites", () => {
  const result = gate();
  assert.equal(result.finalDecision, "COMPRA");
  assert.equal(result.blocked, false);
});

test("captura velha demais bloqueia o sinal (75s)", () => {
  const result = gate({ capturedAt: NOW - 90_000 });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.equal(result.blocked, true);
  assert.ok(result.gateReasons.some((reason) => reason.includes("90s")));
});

test("confianca abaixo do minimo bloqueia", () => {
  const result = gate({ raw: raw({ confidence: 60 }) });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.ok(result.gateReasons.some((reason) => reason.includes("60%")));
});

test("qualidade ruim bloqueia", () => {
  const result = gate({ quality: { width: 500, height: 300, bytes: 1000, score: 40 } });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.equal(result.blocked, true);
});

test("IA marcando imagem ilegivel bloqueia", () => {
  const result = gate({ raw: raw({ quality_ok: false }) });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
});

test("verificador discordando bloqueia", () => {
  const result = gate({ verifierAgree: false });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.ok(result.gateReasons.some((reason) => reason.includes("verificador")));
});

test("modo geral nunca emite sinal de mercado", () => {
  const result = gate({ mode: "general" });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.equal(result.blocked, true);
});

test("capturedAt ausente ou muito no futuro bloqueia", () => {
  assert.equal(gate({ capturedAt: 0 }).finalDecision, NEUTRAL_DECISION);
  assert.equal(gate({ capturedAt: NOW + 10 * 60_000 }).finalDecision, NEUTRAL_DECISION);
});

test("IA neutra passa sem bloqueio, mas continua neutra", () => {
  const result = gate({ raw: raw({ decision: NEUTRAL_DECISION }) });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.equal(result.blocked, false);
});

test("validateAnalyzeRequest aceita payload valido e rejeita invalidos", () => {
  const valid = {
    mode: "market",
    image: { data: "aGVsbG8=", mime: "image/png" },
    market: { asset: "Bitcoin", symbol: "BTC" },
    capturedAt: NOW,
    quality,
  };
  const parsed = validateAnalyzeRequest(valid);
  assert.equal(parsed.mode, "market");
  assert.equal(parsed.market?.symbol, "BTC");

  assert.throws(() => validateAnalyzeRequest({ ...valid, mode: "x" }));
  assert.throws(() => validateAnalyzeRequest({ ...valid, image: { data: "", mime: "image/png" } }));
  assert.throws(() => validateAnalyzeRequest({ ...valid, image: { data: "aGVsbG8=", mime: "image/gif" } }));
  assert.throws(() => validateAnalyzeRequest({ ...valid, capturedAt: "ontem" }));
  assert.throws(() => validateAnalyzeRequest({ ...valid, quality: { width: 1 } }));
  assert.throws(() => validateAnalyzeRequest(null));
});
