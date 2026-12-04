import { authorizeRequest, getAccessConfig } from "../src/server/access.js";
import { systemHealth } from "../src/server/ai/health.js";
import { log } from "../src/server/ai/logger.js";
import { buildRegistry, buildRoutePlan } from "../src/server/ai/registry.js";
import { getMemoryConfig } from "../src/server/supabase.js";
import { json, toVercelHandler, type ApiHandler } from "../src/server/vercel-runtime.js";

/**
 * GET /api/health           -> status de configuracao (sem segredos, sem custo)
 * GET /api/health?probe=1   -> ping real em cada provedor de IA + memoria.
 * O probe exige o segredo de automacao da Vercel (header ou query
 * `x-vercel-protection-bypass`), entao continua protegido mesmo se a
 * Deployment Protection for desligada no futuro.
 */
export const handler: ApiHandler = async (req) => {
  const env = process.env;
  if (req.method !== "GET") return json({ error: "Metodo nao permitido." }, 405);

  const url = new URL(req.url);
  const registry = buildRegistry(env);
  const plan = buildRoutePlan(env, registry);
  const base = {
    ok: true,
    gateEnabled: getAccessConfig(env).gateEnabled,
    ...systemHealth(env),
    routePlan: plan.map((entry) => `${entry.provider}:${entry.model}`),
    analyzedAt: new Date().toISOString(),
  };

  if (url.searchParams.get("probe") !== "1") return json(base);

  const expected = env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
  const provided =
    url.searchParams.get("x-vercel-protection-bypass") ??
    req.headers.get("x-vercel-protection-bypass") ??
    "";
  const bypassOk = Boolean(expected) && provided === expected;
  const sessionOk = authorizeRequest(req, getAccessConfig(env), env).ok;
  if (!bypassOk && !sessionOk) {
    return json({ error: "Probe nao autorizado. Entre no app ou use o bypass de automacao." }, 401);
  }

  const providers: Record<string, unknown> = {};
  for (const provider of registry) {
    const entry = plan.find((item) => item.provider === provider.name);
    const model = entry?.model ?? provider.defaultModel;
    const started = Date.now();
    try {
      const result = await provider.call({
        system: 'Voce e um teste de conectividade. Responda somente com o JSON {"ok":true}.',
        prompt: "ping",
        image: null,
        model,
        timeoutMs: Math.min(provider.timeoutMs, 15000),
      });
      providers[provider.name] = { ok: true, model, ms: Date.now() - started, sample: result.text.slice(0, 80) };
    } catch (err) {
      providers[provider.name] = {
        ok: false,
        model,
        ms: Date.now() - started,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 240),
      };
    }
  }

  let memory: Record<string, unknown> = { enabled: false };
  const memoryConfig = getMemoryConfig(env);
  if (memoryConfig.enabled) {
    const started = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${memoryConfig.url}/rest/v1/neuryx_analyses?select=id&limit=1`, {
        headers: { apikey: memoryConfig.key, authorization: `Bearer ${memoryConfig.key}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      memory = { enabled: true, ok: res.ok, status: res.status, ms: Date.now() - started };
    } catch (err) {
      memory = { enabled: true, ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
    }
  }

  log("health_probe", { providers: registry.length, memory: memoryConfig.enabled });
  return json({ ...base, probe: { providers, memory } });
};

const vercelHandler = toVercelHandler(handler);
export const GET = vercelHandler.GET;
export const POST = vercelHandler.POST;
export default vercelHandler;
