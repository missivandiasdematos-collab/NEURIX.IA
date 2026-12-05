import { Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { FormEvent, ReactNode, useCallback, useEffect, useState } from "react";
import type { AuthStatus } from "../types";
import { clearToken, fetchStatus, getToken, login, UNAUTHORIZED_EVENT, verifySession } from "../lib/analysis-api";
import { playCue } from "../lib/sound";

type GateState = "checking" | "locked" | "open";

export function AccessGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>("checking");
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const bootstrap = useCallback(async () => {
    try {
      const nextStatus = await fetchStatus();
      setStatus(nextStatus);
      if (!nextStatus.gateEnabled) {
        setState("open");
        return;
      }
      if (getToken() && (await verifySession())) {
        setState("open");
        return;
      }
      clearToken();
      setState("locked");
    } catch {
      setError("Nao foi possivel falar com o servidor. Recarregue a pagina.");
      setState("locked");
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const onUnauthorized = () => {
      setState("locked");
      setError("Sessao expirada. Entre novamente com seu codigo.");
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await login(code);
      setCode("");
      setState("open");
      playCue("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao entrar.");
      playCue("error");
    } finally {
      setBusy(false);
    }
  }

  if (state === "checking") {
    return (
      <div className="gate-screen">
        <div className="gate-card">
          <span className="logo-mark" />
          <span className="brand-name">NEURYX.IA</span>
          <span className="loader" />
          <p className="gate-caption">Verificando acesso...</p>
        </div>
      </div>
    );
  }

  if (state === "open") return <>{children}</>;

  const providersOn = status
    ? [status.providers.google, status.providers.groq, status.providers.openrouter].filter(Boolean).length
    : 0;

  return (
    <div className="gate-screen">
      <form className="gate-card" onSubmit={handleSubmit}>
        <span className="logo-mark" />
        <span className="brand-name">NEURYX.IA</span>
        <p className="gate-caption">Plataforma privada de analise visual com IA</p>

        <label className="gate-field">
          <span className="gate-label">
            <Lock size={15} /> Codigo de acesso
          </span>
          <span className="gate-input-row">
            <input
              type={showCode ? "text" : "password"}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Digite seu codigo privado"
              autoFocus
              autoComplete="current-password"
              disabled={busy}
            />
            <button
              type="button"
              className="gate-eye"
              aria-label={showCode ? "Ocultar codigo" : "Mostrar codigo"}
              onClick={() => setShowCode((value) => !value)}
            >
              {showCode ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </span>
        </label>

        {error && <p className="gate-error">{error}</p>}

        <button className="gate-submit" type="submit" disabled={busy || code.trim().length === 0}>
          <ShieldCheck size={18} />
          {busy ? "Verificando..." : "Entrar"}
        </button>

        <div className="gate-status">
          <span className={providersOn > 0 ? "ok" : "warn"}>
            IA: {providersOn > 0 ? `${providersOn} provedor(es) ativo(s)` : "nenhum provedor configurado"}
          </span>
          <span className={status?.memory ? "ok" : "muted"}>
            Memoria: {status?.memory ? "Supabase conectado" : "local no navegador"}
          </span>
          {status?.demo && <span className="warn">Modo demonstracao ativo</span>}
        </div>
      </form>
    </div>
  );
}
