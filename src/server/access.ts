import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export interface AccessConfig {
  hashes: string[];
  secret: string;
  gateEnabled: boolean;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function normalizeCode(code: string): string {
  return code.trim().replace(/\s+/g, " ");
}

export function parseHashes(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const cleaned = part.trim().toLowerCase().replace(/^sha256:/, "");
    if (/^[0-9a-f]{64}$/.test(cleaned)) seen.add(cleaned);
  }
  return [...seen];
}

export function getAccessConfig(env: NodeJS.ProcessEnv = process.env): AccessConfig {
  const hashes = parseHashes(env.PRIVATE_ACCESS_CODE_HASHES);
  const secret = env.ACCESS_SECRET ?? "";
  return { hashes, secret, gateEnabled: hashes.length > 0 && secret.length >= 16 };
}

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
}

export function verifyCode(code: string, config: AccessConfig): string | null {
  if (!code) return null;
  const hash = sha256Hex(normalizeCode(code));
  return config.hashes.includes(hash) ? hash : null;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export function issueToken(codeHash: string, config: AccessConfig, now = Date.now()): string {
  const payload = base64url(JSON.stringify({ h: codeHash.slice(0, 16), exp: now + TOKEN_TTL_MS }));
  const signature = base64url(createHmac("sha256", config.secret).update(payload).digest());
  return `${payload}.${signature}`;
}

export interface TokenCheck {
  ok: boolean;
  expiresAt?: number;
  reason?: string;
}

export function verifyToken(token: string, config: AccessConfig, now = Date.now()): TokenCheck {
  if (!token || !config.gateEnabled) return { ok: false, reason: "sem-token" };
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "formato" };
  const [payload, signature] = parts as [string, string];

  const expected = base64url(createHmac("sha256", config.secret).update(payload).digest());
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "assinatura" };

  let parsed: { h?: string; exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "payload" };
  }

  if (typeof parsed.exp !== "number" || parsed.exp <= now) return { ok: false, reason: "expirado" };
  if (typeof parsed.h !== "string" || !config.hashes.some((hash) => hash.startsWith(parsed.h!))) {
    return { ok: false, reason: "revogado" };
  }
  return { ok: true, expiresAt: parsed.exp };
}

export type AuthResult = { ok: true } | { ok: false; status: number; message: string };

export function authorizeRequest(req: Request, config: AccessConfig, env: NodeJS.ProcessEnv = process.env): AuthResult {
  if (!config.gateEnabled) {
    if (isProductionEnv(env)) {
      return {
        ok: false,
        status: 503,
        message: "Gate de acesso nao configurado. Defina PRIVATE_ACCESS_CODE_HASHES e ACCESS_SECRET.",
      };
    }
    return { ok: true };
  }

  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const check = verifyToken(token, config);
  if (check.ok) return { ok: true };
  return { ok: false, status: 401, message: "Acesso negado. Entre com seu codigo de acesso novamente." };
}

/** Rate-limit best-effort em memoria (por instancia de lambda). */
const attempts = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit = 12, windowMs = 5 * 60 * 1000, now = Date.now()): boolean {
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

export function resetRateLimit(): void {
  attempts.clear();
}
