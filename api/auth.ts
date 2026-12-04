import {
  getAccessConfig,
  isProductionEnv,
  issueToken,
  rateLimit,
  TOKEN_TTL_MS,
  verifyCode,
  verifyToken,
} from "../src/server/access.js";
import { systemHealth } from "../src/server/ai/health.js";
import { log } from "../src/server/ai/logger.js";
import {
  ApiValidationError,
  clientIp,
  errorJson,
  json,
  readJson,
  toVercelHandler,
  type ApiHandler,
} from "../src/server/vercel-runtime.js";

export const handler: ApiHandler = async (req) => {
  const env = process.env;
  const config = getAccessConfig(env);

  if (req.method === "GET") {
    return json({ gateEnabled: config.gateEnabled, ...systemHealth(env) });
  }

  if (req.method !== "POST") return errorJson("Metodo nao permitido.", 405, "METHOD");

  let body: Record<string, unknown>;
  try {
    body = await readJson(req, 10_000);
  } catch (err) {
    if (err instanceof ApiValidationError) return errorJson(err.message, 400, "BAD_REQUEST");
    throw err;
  }

  const action = typeof body.action === "string" ? body.action : "login";

  if (action === "verify") {
    if (!config.gateEnabled) {
      return json({ ok: !isProductionEnv(env), dev: !isProductionEnv(env) });
    }
    const token = typeof body.token === "string" ? body.token : "";
    const check = verifyToken(token, config);
    return check.ok ? json({ ok: true, expiresAt: check.expiresAt }) : json({ ok: false }, 401);
  }

  if (action !== "login") return errorJson("Acao desconhecida.", 400, "BAD_REQUEST");

  if (!rateLimit(`auth:${clientIp(req)}`)) {
    return errorJson("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429, "RATE_LIMIT");
  }

  if (!config.gateEnabled) {
    if (isProductionEnv(env)) {
      return errorJson(
        "Gate de acesso nao configurado. Defina PRIVATE_ACCESS_CODE_HASHES e ACCESS_SECRET no projeto.",
        503,
        "GATE_NOT_CONFIGURED",
      );
    }
    return json({ token: "dev-open", expiresAt: Date.now() + TOKEN_TTL_MS, dev: true });
  }

  const code = typeof body.code === "string" ? body.code : "";
  const hash = verifyCode(code, config);
  if (!hash) {
    log("auth_denied", { ip: clientIp(req) });
    return errorJson("Codigo de acesso invalido.", 401, "INVALID_CODE");
  }

  const token = issueToken(hash, config);
  log("auth_ok", {});
  return json({ token, expiresAt: Date.now() + TOKEN_TTL_MS });
};

const vercelHandler = toVercelHandler(handler);
export const GET = vercelHandler.GET;
export const POST = vercelHandler.POST;
export default vercelHandler;
