import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

const API_ENV_KEYS = [
  "ACCESS_SECRET",
  "PRIVATE_ACCESS_CODE_HASHES",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "AI_GOOGLE_API_KEY",
  "GROQ_API_KEY",
  "AI_GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "AI_OPENROUTER_API_KEY",
  "AI_VISION_MODEL_PREFERENCES",
  "AI_GOOGLE_TIMEOUT_MS",
  "AI_GROQ_TIMEOUT_MS",
  "AI_OPENROUTER_TIMEOUT_MS",
  "AI_PROVIDER_TIMEOUT_MS",
  "AI_MAX_PROVIDER_ATTEMPTS",
  "AI_TOTAL_DEADLINE_MS",
  "AI_ENABLE_VERIFIER",
  "ANALYSIS_MAX_AGE_MS",
  "DECISION_MIN_CONFIDENCE",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "AI_DEMO_MODE",
];

/**
 * Em dev, monta os handlers de /api dentro do proprio Vite, para que o
 * preview local tenha o mesmo comportamento das funcoes da Vercel.
 */
function devApiPlugin(mode: string): Plugin {
  return {
    name: "neuryx-dev-api",
    apply: "serve",
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), "");
      for (const key of API_ENV_KEYS) {
        if (process.env[key] === undefined && env[key] !== undefined) {
          process.env[key] = env[key];
        }
      }

      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? "";
        const match = url.match(/^\/api\/(auth|analyze|feedback|health)(\?|$)/);
        if (!match) return next();

        try {
          const mod = (await server.ssrLoadModule(`/api/${match[1]}.ts`)) as {
            default: (req: Request) => Promise<Response>;
          };
          const host = req.headers.host ?? "localhost";
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue;
            headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
          }
          const request = new Request(`http://${host}${url}`, {
            method: req.method ?? "GET",
            headers,
            body: chunks.length > 0 ? new Uint8Array(Buffer.concat(chunks)) : undefined,
          });
          const response = await mod.default(request);
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          server.config.logger.error(`[neuryx-dev-api] ${err instanceof Error ? err.stack : String(err)}`);
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: "Erro interno no dev server." }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: "/",
  plugins: [react(), devApiPlugin(mode)],
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    allowedHosts: true,
  },
}));
