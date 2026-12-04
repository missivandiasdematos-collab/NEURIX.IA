import assert from "node:assert/strict";
import { test } from "node:test";
import { AiError, timeoutError } from "../src/server/ai/errors";
import { buildRoutePlan, classifyModel, parseModelPreferences } from "../src/server/ai/registry";
import { runWithFallback } from "../src/server/ai/router";
import type { AiProvider, RoutePlanEntry } from "../src/server/ai/types";

const REAL_PREFS =
  "qwen/qwen3.8-27b,qwen/qwen3.6-27b,dots-studio/dots-3-note-preview:free,gemini-3.5-flash,openrouter/free,gemini-3.7-flash,gemini-3.6-flash,gemini-3.8-flash,minimax/minimax-m3:free,google/gemma-4-26b-a4b-it:free,google/gemma-4-31b-it:free";

function fakeProvider(name: AiProvider["name"], behavior: "ok" | "fail" | "timeout", delayMs = 0): AiProvider {
  return {
    name,
    configured: true,
    defaultModel: `${name}-default`,
    timeoutMs: 1000,
    async call(input) {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (behavior === "fail") throw new AiError("falhou", "HTTP", true, 500);
      if (behavior === "timeout") throw timeoutError(input.timeoutMs);
      return { text: '{"ok":true}', provider: name, model: input.model, ms: 1 };
    },
  };
}

test("classifyModel roteia gemini -> google, com '/' ou ':free' -> openrouter, simples -> groq", () => {
  assert.equal(classifyModel("gemini-3.6-flash"), "google");
  assert.equal(classifyModel("qwen/qwen3.8-27b"), "openrouter");
  assert.equal(classifyModel("openrouter/free"), "openrouter");
  assert.equal(classifyModel("minimax/minimax-m3:free"), "openrouter");
  assert.equal(classifyModel("llama-4-scout"), "groq");
});

test("plano respeita a ordem das preferencias e filtra provedores sem chave", () => {
  const entries = parseModelPreferences(REAL_PREFS);
  assert.equal(entries[0]!.model, "qwen/qwen3.8-27b");
  assert.equal(entries[0]!.provider, "openrouter");

  const registry = [fakeProvider("google", "ok")];
  const plan = buildRoutePlan({ AI_VISION_MODEL_PREFERENCES: REAL_PREFS } as NodeJS.ProcessEnv, registry);

  assert.ok(plan.length > 0);
  assert.ok(plan.every((entry) => entry.provider === "google"));
  assert.equal(plan[0]!.model, "gemini-3.5-flash");
});

test("plano adiciona defaults dos provedores configurados sem preferencia", () => {
  const registry = [fakeProvider("groq", "ok"), fakeProvider("openrouter", "ok")];
  const plan = buildRoutePlan({} as NodeJS.ProcessEnv, registry);
  assert.deepEqual(plan, [
    { provider: "groq", model: "groq-default" },
    { provider: "openrouter", model: "openrouter-default" },
  ]);
});

test("router faz fallback do provedor que falha para o proximo", async () => {
  const registry = [fakeProvider("google", "fail"), fakeProvider("openrouter", "ok")];
  const plan: RoutePlanEntry[] = [
    { provider: "google", model: "gemini-x" },
    { provider: "openrouter", model: "qwen-x" },
  ];
  const { result, attempts } = await runWithFallback(registry, plan, { system: "s", prompt: "p" }, {} as NodeJS.ProcessEnv);
  assert.equal(result.provider, "openrouter");
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0]!.ok, false);
  assert.equal(attempts[1]!.ok, true);
});

test("router respeita AI_MAX_PROVIDER_ATTEMPTS", async () => {
  const registry = [fakeProvider("google", "fail"), fakeProvider("groq", "fail"), fakeProvider("openrouter", "ok")];
  const plan: RoutePlanEntry[] = [
    { provider: "google", model: "a" },
    { provider: "groq", model: "b" },
    { provider: "openrouter", model: "c" },
  ];
  await assert.rejects(
    runWithFallback(registry, plan, { system: "s", prompt: "p" }, { AI_MAX_PROVIDER_ATTEMPTS: "2" } as NodeJS.ProcessEnv),
    (err: unknown) => err instanceof AiError && err.code === "ALL_PROVIDERS_FAILED" && err.attempts?.length === 2,
  );
});

test("router para quando o prazo total estoura", async () => {
  let clock = 0;
  const slow: AiProvider = {
    ...fakeProvider("google", "ok"),
    async call(input) {
      clock += 6000;
      return { text: "{}", provider: "google", model: input.model, ms: 1 };
    },
  };
  const registry = [slow, fakeProvider("openrouter", "ok")];
  const plan: RoutePlanEntry[] = [
    { provider: "google", model: "a" },
    { provider: "openrouter", model: "b" },
  ];
  const { result } = await runWithFallback(
    registry,
    plan,
    { system: "s", prompt: "p" },
    { AI_TOTAL_DEADLINE_MS: "5000" } as NodeJS.ProcessEnv,
    () => clock,
  );
  assert.equal(result.provider, "google");
  assert.equal(clock, 6000);
});

test("router sem provedores lanca ALL_PROVIDERS_FAILED com attempts vazio", async () => {
  await assert.rejects(
    runWithFallback([], [], { system: "s", prompt: "p" }, {} as NodeJS.ProcessEnv),
    (err: unknown) => err instanceof AiError && err.attempts?.length === 0,
  );
});
