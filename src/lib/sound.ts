/**
 * Sistema de som do NEURYX.IA — 100% sintetizado via Web Audio API.
 *
 * Design (pesquisado em UX sound design / Material Design / earcons):
 * - Cliques: blip curto (~45ms), neutro, sutil — nunca em digitacao/hover/scroll.
 * - Sinal COMPRA: arpejo ASCENDENTE (E5-G#5-B5) — positivo, resolvido.
 * - Sinal VENDA: arpejo DESCENDENTE (B5-G#5-E5) — mesma familia, direcao oposta.
 * - NAO FAZER NADA: tom neutro grave, calmo, sem resolver.
 * - Analisando: pad ambiente suave (110Hz + quinta) com "respiracao" lenta
 *   + tick macio a cada 1.6s (acompanha as mensagens do pipeline). Nao resolve.
 * - Erro: dois "thunks" graves e macios — informa, nao pune.
 * - Sucesso/confirmacao: duas notas ascendentes curtas.
 * - Tudo < 0.5s, ganhos <= 0.14, variacao aleatoria sutil por disparo.
 * - Mute global persistido (neuryx:sound), respeita prefers-reduced-motion.
 * - AudioContext so nasce/resume em gesto real do usuario (autoplay policy).
 * - Pad pausa quando a aba fica oculta e volta quando ela reaparece.
 *
 * Todas as funcoes sao no-op seguros fora do navegador (testes em Node).
 */
import type { AnalysisMode, Decision } from "../types";

export type CueName =
  | "click"
  | "toggleOn"
  | "toggleOff"
  | "buy"
  | "sell"
  | "neutral"
  | "done"
  | "success"
  | "error"
  | "visionOn"
  | "visionOff"
  | "feedbackGain"
  | "feedbackLoss"
  | "tick";

interface CueNote {
  /** Frequencia inicial em Hz. */
  f: number;
  /** Inicio relativo em segundos. */
  t: number;
  /** Duracao em segundos. */
  d: number;
  /** Ganho de pico (0-1, sempre sutil). */
  g: number;
  /** Forma de onda (padrao: sine). */
  type?: OscillatorType;
  /** Deslize de frequencia ate este valor (glide). */
  slide?: number;
}

/** Fonte unica de verdade dos cues — os testes validam estes limites. */
export const CUE_SPECS: Record<CueName, CueNote[]> = {
  click: [{ f: 1700, t: 0, d: 0.045, g: 0.1, slide: 1250 }],
  toggleOn: [
    { f: 880, t: 0, d: 0.05, g: 0.08 },
    { f: 1318.5, t: 0.055, d: 0.07, g: 0.08 },
  ],
  toggleOff: [
    { f: 1318.5, t: 0, d: 0.05, g: 0.08 },
    { f: 880, t: 0.055, d: 0.07, g: 0.08 },
  ],
  buy: [
    { f: 659.25, t: 0, d: 0.12, g: 0.13 },
    { f: 830.61, t: 0.1, d: 0.12, g: 0.13 },
    { f: 987.77, t: 0.2, d: 0.22, g: 0.14 },
  ],
  sell: [
    { f: 987.77, t: 0, d: 0.12, g: 0.13 },
    { f: 830.61, t: 0.1, d: 0.12, g: 0.13 },
    { f: 659.25, t: 0.2, d: 0.22, g: 0.14 },
  ],
  neutral: [
    { f: 440, t: 0, d: 0.22, g: 0.1 },
    { f: 220, t: 0, d: 0.22, g: 0.05 },
  ],
  done: [
    { f: 659.25, t: 0, d: 0.09, g: 0.1 },
    { f: 880, t: 0.09, d: 0.16, g: 0.1 },
  ],
  success: [
    { f: 523.25, t: 0, d: 0.09, g: 0.11 },
    { f: 783.99, t: 0.09, d: 0.18, g: 0.11 },
  ],
  error: [
    { f: 196, t: 0, d: 0.12, g: 0.12, slide: 130 },
    { f: 147, t: 0.15, d: 0.16, g: 0.11, slide: 110 },
  ],
  visionOn: [{ f: 320, t: 0, d: 0.2, g: 0.08, slide: 920 }],
  visionOff: [{ f: 920, t: 0, d: 0.2, g: 0.08, slide: 320 }],
  feedbackGain: [
    { f: 740, t: 0, d: 0.07, g: 0.1 },
    { f: 1108.7, t: 0.07, d: 0.12, g: 0.1 },
  ],
  feedbackLoss: [{ f: 330, t: 0, d: 0.16, g: 0.09, slide: 260 }],
  tick: [{ f: 520, t: 0, d: 0.05, g: 0.045 }],
};

export const SOUND_STORAGE_KEY = "neuryx:sound";
const MASTER_VOLUME = 0.9;
const ANALYZING_TICK_MS = 1600;

/** Preferencia persistida vence; sem preferencia, reduced-motion = mudo. */
export function resolveSoundEnabled(stored: string | null, reducedMotion: boolean): boolean {
  if (stored === "off") return false;
  if (stored === "on") return true;
  return !reducedMotion;
}

/** Mapeia o resultado da analise para o cue certo. */
export function signalSoundFor(decision: Decision, mode: AnalysisMode): CueName {
  if (mode === "general") return "done";
  if (decision === "COMPRA") return "buy";
  if (decision === "VENDA") return "sell";
  return "neutral";
}

function browser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function readStored(): string | null {
  if (!browser()) return null;
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY);
  } catch {
    return null;
  }
}

function prefersReducedMotion(): boolean {
  if (!browser() || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

let enabled = resolveSoundEnabled(readStored(), prefersReducedMotion());
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let initialized = false;

let analyzingWanted = false;
let padNodes: { oscs: OscillatorNode[]; gain: GainNode; lfo: OscillatorNode } | null = null;
let tickTimer: number | null = null;

export function isSoundEnabled(): boolean {
  return enabled;
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  if (browser()) {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, on ? "on" : "off");
    } catch {
      /* armazenamento indisponivel — segue so em memoria */
    }
  }
  if (master && ctx) {
    master.gain.setTargetAtTime(on ? MASTER_VOLUME : 0, ctx.currentTime, 0.02);
  }
  if (!on) {
    pausePad();
  } else if (analyzingWanted) {
    resumePad();
  }
}

function ensureContext(): AudioContext | null {
  if (!browser()) return null;
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.ratio.value = 4;
      compressor.connect(ctx.destination);
      master = ctx.createGain();
      master.gain.value = enabled ? MASTER_VOLUME : 0;
      master.connect(compressor);
    } catch {
      ctx = null;
      master = null;
      return null;
    }
  }
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => undefined);
  }
  return ctx;
}

function scheduleNote(ac: AudioContext, out: GainNode, note: CueNote, when: number): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = note.type ?? "sine";
  // Variacao sutil por disparo: nada de repeticao robotica identica.
  osc.detune.value = Math.random() * 12 - 6;
  const peak = note.g * (0.92 + Math.random() * 0.12);
  osc.frequency.setValueAtTime(note.f, when);
  if (note.slide) {
    osc.frequency.exponentialRampToValueAtTime(note.slide, when + note.d);
  }
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(peak, when + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + note.d);
  osc.connect(gain);
  gain.connect(out);
  osc.start(when);
  osc.stop(when + note.d + 0.05);
}

/** Toca um cue. No-op seguro em Node, com mute, ou sem Web Audio. */
export function playCue(name: CueName): void {
  if (!enabled || !browser()) return;
  const ac = ensureContext();
  if (!ac || !master) return;
  const now = ac.currentTime + 0.005;
  for (const note of CUE_SPECS[name]) {
    scheduleNote(ac, master, note, now + note.t);
  }
}

/** Som certo para o sinal que acabou de chegar. */
export function playSignal(decision: Decision, mode: AnalysisMode): void {
  playCue(signalSoundFor(decision, mode));
}

function startPad(): void {
  const ac = ensureContext();
  if (!ac || !master || padNodes) return;
  const gain = ac.createGain();
  gain.gain.value = 0.0001;
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 480;
  gain.connect(filter);
  filter.connect(master);

  const freqs = [110, 164.81, 220];
  const oscs = freqs.map((f, i) => {
    const osc = ac.createOscillator();
    osc.type = i === 2 ? "triangle" : "sine";
    osc.frequency.value = f;
    osc.detune.value = i * 3 - 3;
    const og = ac.createGain();
    og.gain.value = i === 2 ? 0.25 : 0.6;
    osc.connect(og);
    og.connect(gain);
    osc.start();
    return osc;
  });

  // "Respiracao" lenta: o pad pulsa sem nunca resolver.
  const lfo = ac.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 0.25;
  const lfoGain = ac.createGain();
  lfoGain.gain.value = 0.01;
  lfo.connect(lfoGain);
  lfoGain.connect(gain.gain);
  lfo.start();

  gain.gain.setTargetAtTime(0.022, ac.currentTime, 0.35);
  padNodes = { oscs, gain, lfo };

  if (tickTimer === null) {
    tickTimer = window.setInterval(() => playCue("tick"), ANALYZING_TICK_MS);
  }
}

function pausePad(): void {
  if (tickTimer !== null) {
    window.clearInterval(tickTimer);
    tickTimer = null;
  }
  if (!padNodes || !ctx) return;
  const { oscs, gain, lfo } = padNodes;
  padNodes = null;
  const t = ctx.currentTime;
  gain.gain.cancelScheduledValues(t);
  gain.gain.setTargetAtTime(0.0001, t, 0.06);
  window.setTimeout(() => {
    oscs.forEach((osc) => {
      try {
        osc.stop();
      } catch {
        /* ja parado */
      }
    });
    try {
      lfo.stop();
    } catch {
      /* ja parado */
    }
    gain.disconnect();
  }, 350);
}

function resumePad(): void {
  if (!enabled || !analyzingWanted) return;
  startPad();
}

/** Liga o pad suave de "analisando" (idempotente). */
export function startAnalyzing(): void {
  analyzingWanted = true;
  if (!enabled || !browser()) return;
  startPad();
}

/** Desliga o pad imediatamente com fade curto (idempotente). */
export function stopAnalyzing(): void {
  analyzingWanted = false;
  if (!browser()) return;
  pausePad();
}

const INTERACTIVE_SELECTOR =
  'button, a, select, summary, [role="tab"], input[type="checkbox"], input[type="radio"], .upload-zone';

function isDisabled(el: Element): boolean {
  return (
    el.hasAttribute("disabled") ||
    el.getAttribute("aria-disabled") === "true" ||
    (el as HTMLButtonElement).disabled === true
  );
}

function toggleCueFor(input: HTMLInputElement): void {
  // pointerdown acontece antes do change: o estado futuro e o inverso.
  playCue(input.checked ? "toggleOff" : "toggleOn");
}

function handleClickSound(target: EventTarget | null): void {
  if (!(target instanceof Element)) return;
  // O botao de mute tem feedback proprio (toggleOn); nao duplicar clique.
  if (target.closest(".sound-toggle")) return;
  const el = target.closest(INTERACTIVE_SELECTOR);
  if (el && !isDisabled(el)) {
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      toggleCueFor(el);
      return;
    }
    playCue("click");
    return;
  }
  // Clique no texto de um <label> que envolve checkbox/radio (linhas de config).
  const label = target.closest("label");
  if (label && !isDisabled(label)) {
    const input = label.querySelector('input[type="checkbox"], input[type="radio"]');
    if (input instanceof HTMLInputElement && !isDisabled(input)) {
      toggleCueFor(input);
    }
  }
}

/**
 * Instala os listeners globais (uma vez): desbloqueio do AudioContext em
 * gesto real, clique delegado em controles interativos, e pausa do pad
 * quando a aba fica oculta. No-op em Node.
 */
export function initSoundSystem(): void {
  if (!browser() || initialized) return;
  initialized = true;

  document.addEventListener(
    "pointerdown",
    (event) => {
      ensureContext();
      handleClickSound(event.target);
    },
    { capture: true, passive: true },
  );

  // Ativacao por teclado (Enter/Espaco) nao passa por pointerdown.
  document.addEventListener(
    "click",
    (event) => {
      if (event.detail === 0) handleClickSound(event.target);
    },
    { capture: true, passive: true },
  );

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      pausePad();
    } else if (analyzingWanted && enabled) {
      resumePad();
    }
  });
}
