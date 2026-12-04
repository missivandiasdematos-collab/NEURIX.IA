import assert from "node:assert/strict";
import { test } from "node:test";
import { accuracyByRisk, accuracyStats, sparklinePoints, type HistoryEntry } from "../src/lib/memory";

let counter = 0;
function entry(over: Partial<HistoryEntry> = {}): HistoryEntry {
  counter += 1;
  return {
    id: `id-${counter}`,
    at: 1_700_000_000_000 + counter,
    mode: "market",
    asset: "NZD/CHF",
    decision: "COMPRA",
    finalDecision: "COMPRA",
    confidence: 80,
    provider: "google",
    model: "m",
    ...over,
  };
}

test("accuracyStats: precisao real considera apenas avaliadas", () => {
  const entries = [entry({ outcome: "gain" }), entry({ outcome: "gain" }), entry({ outcome: "loss" }), entry({})];
  const s = accuracyStats(entries);
  assert.equal(s.total, 4);
  assert.equal(s.rated, 3);
  assert.equal(s.gains, 2);
  assert.equal(s.losses, 1);
  assert.equal(s.accuracy, 66.7);
  assert.equal(s.trend.length, 3);
});

test("accuracyStats: sem avaliadas -> accuracy null", () => {
  const s = accuracyStats([entry({}), entry({})]);
  assert.equal(s.rated, 0);
  assert.equal(s.accuracy, null);
});

test("accuracyByRisk: separa a precisao por perfil de risco", () => {
  const entries = [
    entry({ risk: "moderate", outcome: "gain" }),
    entry({ risk: "moderate", outcome: "loss" }),
    entry({ risk: "aggressive", outcome: "loss" }),
    entry({ risk: "aggressive", outcome: "loss" }),
    entry({ outcome: "gain" }), // sem perfil: nao entra em nenhum bucket
  ];
  const by = accuracyByRisk(entries);
  const mod = by.find((r) => r.risk === "moderate")!;
  const agg = by.find((r) => r.risk === "aggressive")!;
  const con = by.find((r) => r.risk === "conservative")!;
  assert.equal(mod.rated, 2);
  assert.equal(mod.accuracy, 50);
  assert.equal(agg.rated, 2);
  assert.equal(agg.accuracy, 0);
  assert.equal(con.rated, 0);
  assert.equal(con.accuracy, null);
});

test("sparklinePoints: vazio -> string vazia; senao N pontos", () => {
  assert.equal(sparklinePoints([]), "");
  assert.equal(sparklinePoints([50]).split(" ").length, 1);
  assert.equal(sparklinePoints([0, 50, 100]).split(" ").length, 3);
});
