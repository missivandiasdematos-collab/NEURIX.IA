import type { FeedbackOutcome } from "../src/types.js";
import { authorizeRequest, getAccessConfig } from "../src/server/access.js";
import { log } from "../src/server/ai/logger.js";
import { getMemoryConfig, saveFeedback } from "../src/server/supabase.js";
import {
  ApiValidationError,
  errorJson,
  json,
  readJson,
  toVercelHandler,
  type ApiHandler,
} from "../src/server/vercel-runtime.js";

const OUTCOMES = new Set<FeedbackOutcome>(["gain", "loss", "skip"]);

export const handler: ApiHandler = async (req) => {
  const env = process.env;
  if (req.method !== "POST") return errorJson("Metodo nao permitido.", 405, "METHOD");

  const auth = authorizeRequest(req, getAccessConfig(env), env);
  if (!auth.ok) return errorJson(auth.message, auth.status, "AUTH");

  let body: Record<string, unknown>;
  try {
    body = await readJson(req, 20_000);
  } catch (err) {
    if (err instanceof ApiValidationError) return errorJson(err.message, 400, "BAD_REQUEST");
    throw err;
  }

  const analysisId = typeof body.analysisId === "string" ? body.analysisId : "";
  if (!/^[0-9a-fA-F-]{8,64}$/.test(analysisId)) return errorJson("analysisId invalido.", 400, "BAD_REQUEST");

  const outcome = body.outcome as FeedbackOutcome;
  if (!OUTCOMES.has(outcome)) return errorJson("outcome deve ser gain, loss ou skip.", 400, "BAD_REQUEST");

  const note = typeof body.note === "string" ? body.note : undefined;
  const memory = await saveFeedback(getMemoryConfig(env), analysisId, outcome, note);
  log("feedback", { outcome, memory });
  return json({ ok: true, memory });
};

const vercelHandler = toVercelHandler(handler);
export const GET = vercelHandler.GET;
export const POST = vercelHandler.POST;
export default vercelHandler;
