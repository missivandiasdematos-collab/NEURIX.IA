import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDecisionGate, gateSettings, normalizeRisk, RISK_MIN_CONFIDENCE, validateAnalyzeRequest } from "../src/server/analysis-core";
import { buildAnalystPrompt } from "../src/server/ai/agents";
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
    source: "vision",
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

// ===== Perfil de risco + origem da captura =====

test("print enviado (upload) NAO bloqueia por validade, mesmo antigo", () => {
  const result = gate({ source: "upload", capturedAt: NOW - 60 * 60_000 }); // 1h velho
  assert.equal(result.finalDecision, "COMPRA");
  assert.equal(result.blocked, false);
});

test("upload com relogio adiantado tambem nao bloqueia", () => {
  const result = gate({ source: "upload", capturedAt: NOW + 10 * 60_000 });
  assert.equal(result.finalDecision, "COMPRA");
});

test("vision (ao vivo) continua bloqueando captura velha", () => {
  const result = gate({ source: "vision", capturedAt: NOW - 90_000 });
  assert.equal(result.finalDecision, NEUTRAL_DECISION);
  assert.equal(result.blocked, true);
});

test("gateSettings: confianca minima cai do conservador ao agressivo", () => {
  const c = gateSettings({}, "conservative").minConfidence;
  const m = gateSettings({}, "moderate").minConfidence;
  const a = gateSettings({}, "aggressive").minConfidence;
  assert.ok(c > m && m > a, `esperado c>m>a, veio ${c}/${m}/${a}`);
  assert.equal(m, RISK_MIN_CONFIDENCE.moderate);
});

test("perfil moderado libera sinal com confianca 62 (que o conservador barraria)", () => {
  const settings = gateSettings({}, "moderate");
  const result = gate({ source: "upload", minConfidence: settings.minConfidence, raw: raw({ confidence: 62 }) });
  assert.equal(result.finalDecision, "COMPRA");
  const conservador = gate({ source: "upload", minConfidence: RISK_MIN_CONFIDENCE.conservative, raw: raw({ confidence: 62 }) });
  assert.equal(conservador.finalDecision, NEUTRAL_DECISION);
});

test("normalizeRisk: valores validos passam, resto vira moderate", () => {
  assert.equal(normalizeRisk("aggressive"), "aggressive");
  assert.equal(normalizeRisk("conservative"), "conservative");
  assert.equal(normalizeRisk("moderate"), "moderate");
  assert.equal(normalizeRisk("qualquer"), "moderate");
  assert.equal(normalizeRisk(undefined), "moderate");
});

test("validateAnalyzeRequest: risk/source padrao = moderate/upload", () => {
  const parsed = validateAnalyzeRequest({
    mode: "market",
    image: { data: "aGVsbG8=", mime: "image/png" },
    capturedAt: NOW,
    quality,
  });
  assert.equal(parsed.risk, "moderate");
  assert.equal(parsed.source, "upload");
  const explicit = validateAnalyzeRequest({
    mode: "market",
    image: { data: "aGVsbG8=", mime: "image/png" },
    capturedAt: NOW,
    quality,
    risk: "aggressive",
    source: "vision",
  });
  assert.equal(explicit.risk, "aggressive");
  assert.equal(explicit.source, "vision");
});

test("prompt de mercado muda a postura conforme o perfil e foca no grafico", () => {
  const q = { width: 1280, height: 720, bytes: 300_000, score: 90 };
  const conservador = buildAnalystPrompt("market", null, q, "conservative").system;
  const agressivo = buildAnalystPrompt("market", null, q, "aggressive").system;
  assert.ok(conservador.includes("CONSERVADORA"));
  assert.ok(agressivo.includes("AGRESSIVA"));
  assert.ok(agressivo.includes("GRAFICO DE CANDLES"));
  assert.notEqual(conservador, agressivo);
});

test("prompt de mercado ignora conta/saldo e nunca suprime sinal por tamanho da banca", () => {
  const q = { width: 1280, height: 720, bytes: 300_000, score: 90 };
  const sys = buildAnalystPrompt("market", null, q, "moderate").system;
  assert.ok(sys.includes("IGNORE"));
  assert.ok(/saldo/i.test(sys));
  assert.ok(/banca/i.test(sys));
  assert.ok(/NUNCA influencia o sinal/i.test(sys));
  // nao deve mais autorizar descrever conta/painel como foco da analise
  assert.ok(!sys.includes("Pode manter observacoes do que ve na tela"));
});

test("prompt geral foca no grafico e nao descreve saldo/botoes", () => {
  const q = { width: 1280, height: 720, bytes: 300_000, score: 90 };
  const sys = buildAnalystPrompt("general", null, q).system;
  assert.ok(/NAO descreva saldo/i.test(sys));
  assert.ok(sys.includes("NAO gera sinal"));
});
