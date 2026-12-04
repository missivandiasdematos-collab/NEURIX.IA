import type { IncomingMessage, ServerResponse } from "node:http";

/** Handler universal: recebe um Request web e devolve um Response web. */
export type ApiHandler = (req: Request) => Promise<Response>;

export class ApiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiValidationError";
  }
}

export function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function errorJson(message: string, status: number, code?: string): Response {
  return json({ error: message, code: code ?? undefined }, status);
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 5_000_000): Promise<T> {
  const text = await req.text();
  if (text.length > maxBytes) {
    throw new ApiValidationError("Corpo da requisicao acima do limite permitido.");
  }
  if (!text.trim()) {
    throw new ApiValidationError("Corpo JSON ausente.");
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiValidationError("JSON invalido no corpo da requisicao.");
  }
}

async function readNodeBody(req: IncomingMessage & { body?: unknown }): Promise<Buffer | undefined> {
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return undefined;

  // Alguns runtimes pre-parseiam o corpo; reaproveita quando existir.
  const pre = req.body;
  if (pre !== undefined && pre !== null) {
    if (Buffer.isBuffer(pre)) return pre;
    if (typeof pre === "string") return Buffer.from(pre, "utf8");
    return Buffer.from(JSON.stringify(pre), "utf8");
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return undefined;
  return Buffer.concat(chunks);
}

/**
 * Adapta um handler web para os dois formatos de runtime:
 * - Vercel classico: (req: IncomingMessage, res: ServerResponse)
 * - Vercel fluid / testes / dev: (req: Request) => Response
 */
export function toUniversalHandler(handler: ApiHandler) {
  return async function universal(
    req: Request | IncomingMessage,
    res?: ServerResponse,
  ): Promise<Response | void> {
    if (typeof Request !== "undefined" && req instanceof Request) {
      return handler(req);
    }

    const nodeReq = req as IncomingMessage & { body?: unknown };
    const host = nodeReq.headers.host ?? "localhost";
    const url = new URL(nodeReq.url ?? "/", `http://${host}`);
    const headers = new Headers();
    for (const [key, value] of Object.entries(nodeReq.headers)) {
      if (value === undefined) continue;
      headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
    }

    let response: Response;
    try {
      const body = await readNodeBody(nodeReq);
      const request = new Request(url.toString(), {
        method: nodeReq.method ?? "GET",
        headers,
        body: body === undefined ? undefined : new Uint8Array(body),
      });
      response = await handler(request);
    } catch (err) {
      if (err instanceof ApiValidationError) {
        response = errorJson(err.message, 400, "BAD_REQUEST");
      } else {
        console.error("[neuryx] erro nao tratado no handler:", err instanceof Error ? err.message : err);
        response = errorJson("Erro interno no servidor.", 500, "INTERNAL");
      }
    }

    if (!res) return response;
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const buffer = Buffer.from(await response.arrayBuffer());
    res.end(buffer);
  };
}

export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "local";
}
