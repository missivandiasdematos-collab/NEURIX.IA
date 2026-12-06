import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCompleteAnalysis, parseVerifier } from "../src/server/ai/schema";
import { runWithFallback } from "../src/server/ai/router";
import { saveFeedback } from "../src/server/supabase";
import { benchmarkCases } from "../src/server/evaluation/benchmark";
import { accuracyStats, setOutcome } from "../src/lib/memory";
import type { AiProvider } from "../src/server/ai/types";

const complete = { decision: "COMPRA", confidence: 72, score_factors: ["estrutura_alinhada", "fluxo_dominante", "aceleracao"], score_penalties: [], summary: "Estrutura favorável.", reasons: ["Estrutura: fundos ascendentes."], risks: ["Resistência próxima."], indicators: {}, quality_ok: true };
const text = JSON.stringify(complete);

test("análise operacional rejeita JSON cortado mesmo se reparável", () => {
  assert.throws(() => parseCompleteAnalysis(text.slice(0, text.indexOf('"risks"') + 12), "market"));
  assert.equal(parseCompleteAnalysis(text, "market").decision, "COMPRA");
});

test("campos críticos ausentes, null ou sem riscos não são aceitos", () => {
  for (const change of [{ quality_ok: undefined }, { score_penalties: undefined }, { risks: [] }, { confidence: null }, { reasons: [] }]) {
    assert.throws(() => parseCompleteAnalysis(JSON.stringify({ ...complete, ...change }), "market"));
  }
});

test("verificador com decisão ausente ou cortada não vira discordância", () => {
  assert.throws(() => parseVerifier('{"note":"sem decisão"}'));
  assert.throws(() => parseVerifier('{"agree":"talvez"}'));
  assert.equal(parseVerifier('{"agree":false}').agree, false);
});

function provider(name: AiProvider["name"], response: string): AiProvider {
  return { name, configured: true, defaultModel: "model", timeoutMs: 1000, async call(input) { return { text: response, model: input.model, provider: name, ms: 1 }; } };
}

test("corte em riscos dispara fallback operacional", async () => {
  const registry = [provider("openrouter", text.slice(0, text.indexOf('"risks"') + 12)), provider("google", text)];
  const output = await runWithFallback(registry, [{ provider: "openrouter", model: "a" }, { provider: "google", model: "b" }], { system: "", prompt: "", validate: (v) => { parseCompleteAnalysis(v, "market"); } });
  assert.equal(output.result.provider, "google");
  assert.deepEqual(output.attempts.map((a) => a.ok), [false, true]);
});

test("feedback de linha inexistente não é anunciado como salvo", async () => {
  const old = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("[]", { status: 200 });
    assert.equal(await saveFeedback({ url: "https://example.test", key: "test", enabled: true }, "id", "gain"), "error");
    globalThis.fetch = async () => new Response('[{"id":"id"}]', { status: 200 });
    assert.equal(await saveFeedback({ url: "https://example.test", key: "test", enabled: true }, "id", "gain"), "saved");
  } finally { globalThis.fetch = old; }
});

test("estatística exclui simulações, neutros e descrições", () => {
  const entry = { id: "x", at: 1, mode: "market" as const, asset: "X", decision: "COMPRA" as const, finalDecision: "COMPRA" as const, confidence: 70, provider: "x", model: "x", outcome: "gain" as const };
  const stats = accuracyStats([entry, { ...entry, simulated: true }, { ...entry, finalDecision: "NAO FAZER NADA" }, { ...entry, mode: "general" }]);
  assert.equal(stats.rated, 1);
});

test("feedback local informa falha de armazenamento", () => {
  const old = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => '[{"id":"x"}]', setItem: () => { throw new Error("quota"); } } });
  try { assert.equal(setOutcome("x", "gain", "error").persisted, false); }
  finally { Object.defineProperty(globalThis, "localStorage", { configurable: true, value: old }); }
});

test("benchmark usa mesmo print nos dois modelos e versões sem alterar estratégia ativa", async () => {
  const seen: { image?: string; system: string }[] = [];
  const make = (name: AiProvider["name"]): AiProvider => ({ name, configured: true, defaultModel: "x", timeoutMs: 1000, async call(input) { seen.push({ image: input.image?.data, system: input.system }); return { text, provider: name, model: input.model, ms: 1 }; } });
  const out = await benchmarkCases([{ id: "1", image: { mime: "image/png", data: "SAME" }, quality: { width: 1280, height: 720, bytes: 1, score: 90 } }], [make("google"), make("groq")], [{ provider: "google", model: "a" }, { provider: "groq", model: "b" }], true);
  assert.equal(out.length, 4);
  assert.ok(out.every((r) => r.ok));
  assert.ok(seen.every((v) => v.image === "SAME"));
  assert.ok(!seen[0]!.system.includes("ESTUDO EXPERIMENTAL"));
  assert.ok(seen[1]!.system.includes("ESTUDO EXPERIMENTAL"));
});

test("endpoint de análise: verificador truncado aparece indisponível, sem aprovação falsa", async () => {
  const { handler } = await import("../api/analyze");
  const keys = ["NODE_ENV", "VERCEL_ENV", "GEMINI_API_KEY", "GOOGLE_API_KEY", "AI_GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GROQ_API_KEY", "AI_GROQ_API_KEY", "OPENROUTER_API_KEY", "AI_OPENROUTER_API_KEY", "AI_VISION_MODEL_PREFERENCES", "AI_ENABLE_VERIFIER", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "PRIVATE_ACCESS_CODE_HASHES", "ACCESS_SECRET"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const oldFetch = globalThis.fetch;
  try {
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = "test";
    process.env.GEMINI_API_KEY = "fake";
    process.env.AI_ENABLE_VERIFIER = "1";
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      const responseText = calls === 1 ? text : '{"agree":true,"note":"cortada';
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: responseText }] } }] }), { status: 200 });
    };
    const response = await handler(new Request("http://localhost/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "market", image: { mime: "image/png", data: "aGVsbG8=" }, capturedAt: Date.now(), source: "vision", quality: { width: 1280, height: 720, bytes: 200000, score: 90 } }) }));
    assert.equal(response.status, 200);
    const data = await response.json() as { verifierStatus: string; verifier: unknown; finalDecision: string; source: string; maxAgeMs: number };
    assert.equal(calls, 2);
    assert.equal(data.verifierStatus, "unavailable");
    assert.equal(data.verifier, null);
    assert.equal(data.finalDecision, "COMPRA");
    assert.equal(data.source, "vision");
    assert.ok(data.maxAgeMs > 0);
  } finally {
    globalThis.fetch = oldFetch;
    for (const key of keys) { const value = saved[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
