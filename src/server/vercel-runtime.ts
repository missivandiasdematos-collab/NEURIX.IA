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

/** Detecta um Request web por duck-typing (funciona entre realms/runtimes). */
function isWebRequest(value: unknown): value is Request {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Request>;
  return (
    typeof candidate.url === "string" &&
    typeof candidate.method === "string" &&
    typeof candidate.text === "function" &&
    !!candidate.headers &&
    typeof candidate.headers.get === "function"
  );
}

function redact(message: string): string {
  return message
    .replace(/(sk-[A-Za-z0-9_\-]{6})[A-Za-z0-9_\-]+/g, "$1…")
    .replace(/(AIza[A-Za-z0-9_\-]{4})[A-Za-z0-9_\-]+/g, "$1…")
    .replace(/(gsk_[A-Za-z0-9]{4})[A-Za-z0-9]+/g, "$1…")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer …")
    .slice(0, 320);
}

function errorFromUnknown(err: unknown): Response {
  if (err instanceof ApiValidationError) {
    return errorJson(err.message, 400, "BAD_REQUEST");
  }
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  console.error("[neuryx] handler error:", redact(message));
  return errorJson(`Erro interno: ${redact(message)}`, 500, "INTERNAL");
}

async function readNodeBody(req: IncomingMessage & { body?: unknown }): Promise<Buffer | undefined> {
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return undefined;

  const pre = req.body;
  if (pre !== undefined && pre !== null) {
    if (Buffer.isBuffer(pre)) return pre;
    if (typeof pre === "string") return Buffer.from(pre, "utf8");
    if (typeof pre === "object") return Buffer.from(JSON.stringify(pre), "utf8");
  }

  const chunks: Buffer[] = [];
  try {
    for await (const chunk of req as AsyncIterable<Buffer | string>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  } catch {
    return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

async function nodeToRequest(req: IncomingMessage & { body?: unknown }): Promise<Request> {
  const host = req.headers.host ?? "localhost";
  const rawUrl = req.url ?? "/";
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${host}${rawUrl}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    try {
      headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
    } catch {
      /* header invalido: ignora */
    }
  }
  const method = (req.method ?? "GET").toUpperCase();
  const body = await readNodeBody(req);
  return new Request(url, {
    method,
    headers,
    body: body === undefined ? undefined : new Uint8Array(body),
  });
}

async function sendNodeResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    try {
      res.setHeader(key, value);
    } catch {
      /* noop */
    }
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  res.end(buffer);
}

/**
 * Adapta um handler web para os dois formatos de runtime:
 * - Vercel fluido / testes / dev: (req: Request) => Response
 * - Vercel classico: (req: IncomingMessage, res: ServerResponse)
 * Sempre devolve JSON em caso de erro, com a mensagem real (sanitizada).
 */
export function toUniversalHandler(handler: ApiHandler) {
  return async function universal(
    req: Request | IncomingMessage,
    res?: ServerResponse,
  ): Promise<Response | void> {
    if (isWebRequest(req)) {
      try {
        return await handler(req);
      } catch (err) {
        return errorFromUnknown(err);
      }
    }

    let response: Response;
    try {
      const request = await nodeToRequest(req as IncomingMessage & { body?: unknown });
      response = await handler(request);
    } catch (err) {
      response = errorFromUnknown(err);
    }

    if (!res) return response;
    try {
      await sendNodeResponse(res, response);
    } catch (err) {
      console.error("[neuryx] falha ao escrever resposta:", err instanceof Error ? err.message : err);
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: "Erro interno ao escrever a resposta.", code: "INTERNAL" }));
      }
    }
  };
}

export type WebHandler = (req: Request) => Promise<Response>;

/** Handler web puro (Request -> Response) com try/catch: nunca deixa excecao escapar. */
export function toWebHandler(handler: ApiHandler): WebHandler {
  return async (req: Request): Promise<Response> => {
    try {
      return await handler(req);
    } catch (err) {
      return errorFromUnknown(err);
    }
  };
}

export type VercelHandler = ReturnType<typeof toUniversalHandler> & {
  fetch: WebHandler;
  GET: WebHandler;
  POST: WebHandler;
};

/**
 * Exportacao a prova de runtime: uma FUNCAO (cobre o bridge Node classico
 * `handler(req,res)`) que tambem carrega `.fetch`/`.GET`/`.POST` web handlers
 * (cobre o bridge Web/fluid, que detecta esses metodos). Assim o mesmo export
 * funciona nos dois formatos de runtime da Vercel, sem ambiguidade.
 */
export function toVercelHandler(handler: ApiHandler): VercelHandler {
  const web = toWebHandler(handler);
  const universal = toUniversalHandler(handler) as VercelHandler;
  universal.fetch = web;
  universal.GET = web;
  universal.POST = web;
  return universal;
}

export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "local";
}
