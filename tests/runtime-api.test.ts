import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handler as authHandler } from "../api/auth";
import { handler as analyzeHandler } from "../api/analyze";
import { handler as feedbackHandler } from "../api/feedback";
import { handler as healthHandler } from "../api/health";
import { issueToken, sha256Hex, resetRateLimit } from "../src/server/access";

const SECRET = "runtime-test-secret-32-characters!";
const CODE = "CODIGO-TESTE";
const HASH = sha256Hex(CODE);

const ENV_KEYS = [
  "NODE_ENV",
  "VERCEL_ENV",
  "ACCESS_SECRET",
  "PRIVATE_ACCESS_CODE_HASHES",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "AI_GOOGLE_API_KEY",
  "GROQ_API_KEY",
  "AI_GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "AI_OPENROUTER_API_KEY",
  "AI_DEMO_MODE",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

let saved: Record<string, string | undefined> = {};

before(() => {
  saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.NODE_ENV = "test";
  resetRateLimit();
});

after(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function post(handler: (req: Request) => Promise<Response>, body: unknown, token?: string): Promise<Response> {
  return handler(
    new Request("http://local/api/x", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

const validPayload = {
  mode: "market",
  image: { data: "aGVsbG8=", mime: "image/png" },
  market: { asset: "Bitcoin", symbol: "BTC" },
  capturedAt: Date.now(),
  quality: { width: 1280, height: 720, bytes: 200_000, score: 90 },
};

test("GET /api/auth devolve status sem segredos", async () => {
  const res = await authHandler(new Request("http://local/api/auth"));
  assert.equal(res.status, 200);
  const data = (await res.json()) as Record<string, unknown>;
  assert.equal(data.gateEnabled, false);
  assert.deepEqual(data.providers, { google: false, groq: false, openrouter: false });
  assert.equal("ACCESS_SECRET" in data, false);
});

test("login em dev sem gate devolve token aberto; com gate exige codigo certo", async () => {
  const open = await post(authHandler, { action: "login", code: "" });
  assert.equal(open.status, 200);

  process.env.ACCESS_SECRET = SECRET;
  process.env.PRIVATE_ACCESS_CODE_HASHES = HASH;

  const wrong = await post(authHandler, { action: "login", code: "errado" });
  assert.equal(wrong.status, 401);

  const right = await post(authHandler, { action: "login", code: CODE });
  assert.equal(right.status, 200);
  const data = (await right.json()) as { token: string };
  assert.ok(data.token.includes("."));

  const verify = await post(authHandler, { action: "verify", token: data.token });
  assert.equal(verify.status, 200);

  delete process.env.ACCESS_SECRET;
  delete process.env.PRIVATE_ACCESS_CODE_HASHES;
});

test("analyze exige token quando o gate esta ligado", async () => {
  process.env.ACCESS_SECRET = SECRET;
  process.env.PRIVATE_ACCESS_CODE_HASHES = HASH;

  const denied = await post(analyzeHandler, validPayload);
  assert.equal(denied.status, 401);

  const token = issueToken(HASH, { hashes: [HASH], secret: SECRET, gateEnabled: true });
  const noProviders = await post(analyzeHandler, validPayload, token);
  assert.equal(noProviders.status, 503);
  assert.equal(((await noProviders.json()) as { code: string }).code, "NO_PROVIDERS");

  delete process.env.ACCESS_SECRET;
  delete process.env.PRIVATE_ACCESS_CODE_HASHES;
});

test("analyze valida o payload antes de chamar IA", async () => {
  const bad = await post(analyzeHandler, { ...validPayload, mode: "errado" });
  assert.equal(bad.status, 400);
  const badImage = await post(analyzeHandler, { ...validPayload, image: { data: "x", mime: "image/gif" } });
  assert.equal(badImage.status, 400);
});

test("analyze em modo demo devolve resposta simulada e neutra", async () => {
  process.env.AI_DEMO_MODE = "1";
  const res = await post(analyzeHandler, validPayload);
  assert.equal(res.status, 200);
  const data = (await res.json()) as { finalDecision: string; simulated: boolean; provider: { name: string } };
  assert.equal(data.finalDecision, "NAO FAZER NADA");
  assert.equal(data.simulated, true);
  assert.equal(data.provider.name, "demo");
  delete process.env.AI_DEMO_MODE;
});

test("feedback valida campos e responde ok com memoria desligada", async () => {
  const bad = await post(feedbackHandler, { analysisId: "abc", outcome: "talvez" });
  assert.equal(bad.status, 400);

  const ok = await post(feedbackHandler, {
    analysisId: "123e4567-e89b-12d3-a456-426614174000",
    outcome: "gain",
  });
  assert.equal(ok.status, 200);
  const data = (await ok.json()) as { ok: boolean; memory: string };
  assert.equal(data.ok, true);
  assert.equal(data.memory, "off");
});

test("metodos errados devolvem 405", async () => {
  const res = await analyzeHandler(new Request("http://local/api/analyze", { method: "GET" }));
  assert.equal(res.status, 405);
});

test("GET /api/health sem probe devolve config sem segredos", async () => {
  const res = await healthHandler(new Request("http://local/api/health"));
  assert.equal(res.status, 200);
  const data = (await res.json()) as Record<string, unknown>;
  assert.equal(data.ok, true);
  assert.equal("ACCESS_SECRET" in data, false);
  assert.ok(Array.isArray(data.routePlan));
});

test("probe exige autorizacao quando o gate esta ligado", async () => {
  process.env.ACCESS_SECRET = SECRET;
  process.env.PRIVATE_ACCESS_CODE_HASHES = HASH;

  const denied = await healthHandler(new Request("http://local/api/health?probe=1"));
  assert.equal(denied.status, 401);

  const token = issueToken(HASH, { hashes: [HASH], secret: SECRET, gateEnabled: true });
  const ok = await healthHandler(
    new Request("http://local/api/health?probe=1", { headers: { authorization: `Bearer ${token}` } }),
  );
  assert.equal(ok.status, 200);
  const data = (await ok.json()) as { probe: { providers: Record<string, unknown> } };
  assert.ok(data.probe);
  assert.deepEqual(data.probe.providers, {});

  delete process.env.ACCESS_SECRET;
  delete process.env.PRIVATE_ACCESS_CODE_HASHES;
});

// ===== Caminho Node (req/res) da Vercel classica, via export default =====
import authDefault from "../api/auth";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";

function nodeReq(method: string, url: string, bodyObj?: unknown): IncomingMessage {
  const body = bodyObj === undefined ? null : Buffer.from(JSON.stringify(bodyObj));
  const stream = Readable.from(body ? [body] : []) as unknown as IncomingMessage & {
    method: string; url: string; headers: Record<string, string>;
  };
  stream.method = method;
  stream.url = url;
  stream.headers = { host: "neuryx-ia.vercel.app", "content-type": "application/json" };
  return stream;
}

function nodeRes(): ServerResponse & { body: string } {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    writableEnded: false,
    body: "",
    setHeader(k: string, v: string) { this.headers[k] = v; },
    end(b?: Buffer | string) { this.body = b ? b.toString() : ""; this.writableEnded = true; },
  };
  return res as unknown as ServerResponse & { body: string };
}

test("universal: GET no caminho Node devolve JSON 200", async () => {
  const res = nodeRes();
  await authDefault(nodeReq("GET", "/api/auth"), res);
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body) as { gateEnabled: boolean };
  assert.equal(typeof data.gateEnabled, "boolean");
});

test("universal: POST login no caminho Node devolve token", async () => {
  const res = nodeRes();
  await authDefault(nodeReq("POST", "/api/auth", { action: "login", code: "x" }), res);
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body) as { token: string };
  assert.ok(data.token);
});

test("universal: Request web devolve Response diretamente", async () => {
  const out = await authDefault(new Request("http://local/api/auth"));
  assert.ok(out instanceof Response);
  assert.equal((out as Response).status, 200);
});

test("universal: stream quebrado vira JSON de erro (nunca corpo vazio)", async () => {
  const res = nodeRes();
  const bad = { method: "POST", url: "/api/auth", headers: { host: "x" }, [Symbol.asyncIterator]() { throw new Error("stream-quebrado"); } };
  await authDefault(bad as unknown as IncomingMessage, res);
  // readNodeBody engole o erro de stream -> corpo ausente -> 400 JSON com mensagem clara
  assert.equal(res.statusCode, 400);
  const data = JSON.parse(res.body) as { error: string };
  assert.ok(data.error.length > 0);
});

// ===== Formato de export a prova de runtime (Web/fluid + Node) =====
import * as authModule from "../api/auth";
import * as healthModule from "../api/health";
import * as analyzeModule from "../api/analyze";
import * as feedbackModule from "../api/feedback";

test("exports: cada API expoe GET/POST web e default com .fetch", () => {
  for (const mod of [authModule, healthModule, analyzeModule, feedbackModule]) {
    assert.equal(typeof mod.GET, "function");
    assert.equal(typeof mod.POST, "function");
    assert.equal(typeof mod.default, "function");
    assert.equal(typeof (mod.default as { fetch: unknown }).fetch, "function");
  }
});

test("exports: GET web handler devolve Response JSON (caminho Web/fluid)", async () => {
  const out = await authModule.GET(new Request("http://local/api/auth"));
  assert.ok(out instanceof Response);
  assert.equal(out.status, 200);
  const data = (await out.json()) as { gateEnabled: boolean };
  assert.equal(typeof data.gateEnabled, "boolean");
});

test("exports: default.fetch devolve Response (bridge Web usa .fetch)", async () => {
  const fn = healthModule.default as unknown as { fetch: (r: Request) => Promise<Response> };
  const out = await fn.fetch(new Request("http://local/api/health"));
  assert.ok(out instanceof Response);
  assert.equal(out.status, 200);
  assert.ok(((await out.json()) as { ok: boolean }).ok === true);
});

test("exports: POST analyze sem token -> 401 JSON (nunca excecao)", async () => {
  process.env.VERCEL_ENV = "production";
  process.env.ACCESS_SECRET = "xFnS7tsAgw727HAd";
  process.env.PRIVATE_ACCESS_CODE_HASHES = "17425cbaecef9c42ecc8d07c9ca7d4cecde9e1104a471e491492174e6bd7d647";
  const out = await analyzeModule.POST(new Request("http://local/api/analyze", { method: "POST", body: "{}" }));
  assert.equal(out.status, 401);
  assert.ok(((await out.json()) as { error: string }).error.length > 0);
  delete process.env.VERCEL_ENV;
  delete process.env.ACCESS_SECRET;
  delete process.env.PRIVATE_ACCESS_CODE_HASHES;
});
