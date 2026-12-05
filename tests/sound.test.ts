import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CUE_SPECS,
  isSoundEnabled,
  initSoundSystem,
  playCue,
  playSignal,
  resolveSoundEnabled,
  setSoundEnabled,
  signalSoundFor,
  startAnalyzing,
  stopAnalyzing,
  SOUND_STORAGE_KEY,
  type CueName,
} from "../src/lib/sound";
import { NEUTRAL_DECISION } from "../src/types";

test("resolveSoundEnabled: preferencia persistida vence o reduced-motion", () => {
  assert.equal(resolveSoundEnabled("on", true), true);
  assert.equal(resolveSoundEnabled("off", false), false);
  assert.equal(resolveSoundEnabled("on", false), true);
  assert.equal(resolveSoundEnabled("off", true), false);
});

test("resolveSoundEnabled: sem preferencia, reduced-motion deixa mudo", () => {
  assert.equal(resolveSoundEnabled(null, false), true);
  assert.equal(resolveSoundEnabled(null, true), false);
  assert.equal(resolveSoundEnabled("valor-invalido", false), true);
  assert.equal(resolveSoundEnabled("valor-invalido", true), false);
});

test("signalSoundFor: COMPRA ascendente, VENDA descendente, neutro calmo", () => {
  assert.equal(signalSoundFor("COMPRA", "market"), "buy");
  assert.equal(signalSoundFor("VENDA", "market"), "sell");
  assert.equal(signalSoundFor(NEUTRAL_DECISION, "market"), "neutral");
});

test("signalSoundFor: modo descricao nunca toca sinal de trade", () => {
  assert.equal(signalSoundFor("COMPRA", "general"), "done");
  assert.equal(signalSoundFor("VENDA", "general"), "done");
  assert.equal(signalSoundFor(NEUTRAL_DECISION, "general"), "done");
});

test("CUE_SPECS: todo cue e curto (< 0.5s) e sutil (ganho <= 0.14)", () => {
  for (const [name, notes] of Object.entries(CUE_SPECS) as [CueName, (typeof CUE_SPECS)[CueName]][]) {
    assert.ok(notes.length > 0, `${name} tem notas`);
    for (const note of notes) {
      const end = note.t + note.d;
      assert.ok(end <= 0.5, `${name}: dura ${end}s (<= 0.5s)`);
      assert.ok(note.g > 0 && note.g <= 0.14, `${name}: ganho ${note.g} sutil`);
      assert.ok(note.f >= 80 && note.f <= 4000, `${name}: freq ${note.f} audível e nao estridente`);
      if (note.slide) {
        assert.ok(note.slide >= 80 && note.slide <= 4000, `${name}: slide ${note.slide} valido`);
      }
    }
  }
});

test("CUE_SPECS: compra e venda sao espelhados (mesma familia, direcao oposta)", () => {
  const buyFreqs = CUE_SPECS.buy.map((n) => n.f);
  const sellFreqs = CUE_SPECS.sell.map((n) => n.f);
  assert.deepEqual(sellFreqs, [...buyFreqs].reverse());
  // Compra sobe, venda desce.
  assert.ok(buyFreqs[0]! < buyFreqs[buyFreqs.length - 1]!);
  assert.ok(sellFreqs[0]! > sellFreqs[sellFreqs.length - 1]!);
});

test("CUE_SPECS: erro e grave e distinto do sucesso (nao pune, informa)", () => {
  const errorMax = Math.max(...CUE_SPECS.error.map((n) => n.f));
  const successMin = Math.min(...CUE_SPECS.success.map((n) => n.f));
  assert.ok(errorMax < successMin, "erro vive em registro grave, sucesso em agudo");
});

test("chave de armazenamento do som e estavel", () => {
  assert.equal(SOUND_STORAGE_KEY, "neuryx:sound");
});

test("API de som e no-op segura em Node (sem window/AudioContext)", () => {
  // Nenhuma destas chamadas pode lancar fora do navegador.
  assert.doesNotThrow(() => initSoundSystem());
  assert.doesNotThrow(() => playCue("click"));
  assert.doesNotThrow(() => playCue("buy"));
  assert.doesNotThrow(() => playSignal("COMPRA", "market"));
  assert.doesNotThrow(() => startAnalyzing());
  assert.doesNotThrow(() => stopAnalyzing());
  assert.doesNotThrow(() => setSoundEnabled(false));
  assert.doesNotThrow(() => setSoundEnabled(true));
  assert.equal(typeof isSoundEnabled(), "boolean");
});

test("setSoundEnabled alterna o estado em memoria mesmo sem localStorage", () => {
  setSoundEnabled(false);
  assert.equal(isSoundEnabled(), false);
  setSoundEnabled(true);
  assert.equal(isSoundEnabled(), true);
});
