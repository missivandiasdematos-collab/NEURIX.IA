import {
  Activity,
  AlertTriangle,
  BarChart3,
  Camera,
  Check,
  Clock3,
  Eye,
  History as HistoryIcon,
  Image as ImageIcon,
  Lock,
  LogOut,
  Menu,
  ShieldCheck,
  Timer,
  UploadCloud,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { ChangeEvent, CSSProperties, DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnalysisMode, AnalyzeResponse, AuthStatus, Decision, FeedbackOutcome, ImageQuality, RiskProfile } from "../../types";
import {
  analyze,
  captureFrame,
  clearToken,
  fetchStatus,
  prepareImage,
  probeHealth,
  sendFeedback,
  type HealthProbeResult,
  type PreparedImage,
} from "../../lib/analysis-api";
import {
  accuracyByRisk,
  accuracyStats,
  loadHistory,
  pushHistory,
  setOutcome,
  sparklinePoints,
  type HistoryEntry,
} from "../../lib/memory";
import {
  isSoundEnabled,
  playCue,
  playSignal,
  setSoundEnabled,
  startAnalyzing,
  stopAnalyzing,
} from "../../lib/sound";

const AUTO_VISION_INTERVAL_MS = 25_000;

const TIMEZONE_CITIES: Record<string, string> = {
  "America/Sao_Paulo": "Brasilia",
  "America/Manaus": "Manaus",
  "America/New_York": "Nova York",
  "Europe/London": "Londres",
  "Asia/Tokyo": "Toquio",
};

const RISK_LABEL: Record<RiskProfile, string> = {
  conservative: "Conservador",
  moderate: "Moderado",
  aggressive: "Agressivo",
};

function getTimezoneLabel(timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("pt-BR", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(new Date());
    return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

function decisionClass(decision: Decision): string {
  if (decision === "COMPRA") return "decision-buy";
  if (decision === "VENDA") return "decision-sell";
  return "decision-neutral";
}

function decisionColor(decision: Decision): string {
  if (decision === "COMPRA") return "var(--green)";
  if (decision === "VENDA") return "var(--red)";
  return "var(--orange)";
}

function formatTime(at: number): string {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(new Date(at));
}

/** Relogios atualizam apenas os trechos que exibem tempo, nao todo o painel. */
function useCurrentTime(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [enabled]);
  return now;
}

function ClockWidget({ timeZone, use24h }: { timeZone: string; use24h: boolean }) {
  const now = useCurrentTime(true);
  const formatter = useMemo(() => new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: !use24h,
  }), [use24h]);
  const timezoneLabel = useMemo(() => getTimezoneLabel(timeZone), [timeZone, Math.floor(now / 3_600_000)]);
  const timezoneCity = TIMEZONE_CITIES[timeZone] ?? timeZone;
  return (
    <div className="time-widget" aria-label="Relogio atual">
      <span className="time-icon"><Clock3 size={20} /></span>
      <span>
        <span className="time-value">{formatter.format(new Date(now))}</span>
        <span className="time-zone">{timezoneCity} ({timezoneLabel})</span>
      </span>
    </div>
  );
}

function AutoVisionCountdown({ nextCaptureAt }: { nextCaptureAt: number | null }) {
  const now = useCurrentTime(nextCaptureAt !== null);
  return <span>Autoanálise a cada 25s{nextCaptureAt ? ` · próxima em ${Math.max(0, Math.ceil((nextCaptureAt - now) / 1000))}s` : ""}</span>;
}

function FreshnessBanner({ result, visionConnected, isAnalyzing, onCapture }: {
  result: AnalyzeResponse;
  visionConnected: boolean;
  isAnalyzing: boolean;
  onCapture: () => void;
}) {
  const now = useCurrentTime(result.source === "vision");
  const age = now - result.capturedAt;
  const stale = result.source === "vision" && age > (result.maxAgeMs ?? 75000);
  return (
    <div className={`freshness-banner ${stale ? "stale" : ""}`}>
      {result.source === "vision" ? (
        <>Captura ao vivo há {Math.max(0, Math.floor(age / 1000))}s
          {stale ? " · Leitura antiga: atualize antes de usar." : " · O mercado pode mudar a qualquer momento."}</>
      ) : <>Print enviado · Não é possível confirmar a idade real do gráfico.</>}
      {visionConnected && <button type="button" disabled={isAnalyzing} onClick={onCapture}>Atualizar análise</button>}
    </div>
  );
}

export function DerivShell() {
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<string | null>(null);
  const analyzingRef = useRef(false);
  const preparingRef = useRef(false);
  const captureRef = useRef<() => void>(() => {});
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const [mode, setMode] = useState<AnalysisMode>(
    () => (localStorage.getItem("neuryx:analysis-mode") === "general" ? "general" : "market"),
  );
  const [assetName, setAssetName] = useState(() => localStorage.getItem("neuryx:asset") ?? "");
  const [timeframe, setTimeframe] = useState(() => localStorage.getItem("neuryx:timeframe") ?? "");
  const [risk, setRisk] = useState<RiskProfile>(() => {
    const saved = localStorage.getItem("neuryx:risk");
    return saved === "conservative" || saved === "aggressive" ? saved : "moderate";
  });
  const [timeZone, setTimeZone] = useState(
    () => localStorage.getItem("neuryx:timezone") ?? "America/Sao_Paulo",
  );
  const [use24h, setUse24h] = useState(
    () => localStorage.getItem("neuryx:24h") !== "false",
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [visionConnected, setVisionConnected] = useState(false);
  const [autoVision, setAutoVision] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [analysisMessage, setAnalysisMessage] = useState("Aguardando imagem");
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [quality, setQuality] = useState<ImageQuality | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [splashReady, setSplashReady] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState("");
  const [nextCaptureAt, setNextCaptureAt] = useState<number | null>(null);
  const [healthResult, setHealthResult] = useState<HealthProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());

  function toggleSound() {
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) playCue("toggleOn");
  }

  const stats = useMemo(() => accuracyStats(history), [history]);
  const riskStats = useMemo(() => accuracyByRisk(history), [history]);
  const currentOutcome = useMemo(
    () => (result ? history.find((entry) => entry.id === result.id)?.outcome : undefined),
    [history, result],
  );

  useEffect(() => {
    const onLoad = () => setSplashReady(true);
    if (document.readyState === "complete") {
      setSplashReady(true);
      return;
    }
    window.addEventListener("load", onLoad);
    return () => window.removeEventListener("load", onLoad);
  }, []);

  useEffect(() => {
    void fetchStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => { localStorage.setItem("neuryx:timezone", timeZone); }, [timeZone]);
  useEffect(() => { localStorage.setItem("neuryx:24h", String(use24h)); }, [use24h]);
  useEffect(() => { localStorage.setItem("neuryx:risk", risk); }, [risk]);
  useEffect(() => { localStorage.setItem("neuryx:analysis-mode", mode); }, [mode]);
  useEffect(() => { localStorage.setItem("neuryx:asset", assetName); }, [assetName]);
  useEffect(() => { localStorage.setItem("neuryx:timeframe", timeframe); }, [timeframe]);

  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      stopAnalyzing();
    };
  }, []);

  const setPreview = useCallback((url: string) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreviewUrl(url);
  }, []);

  const runAnalysis = useCallback(
    async (prepared: PreparedImage) => {
      if (analyzingRef.current) {
        URL.revokeObjectURL(prepared.previewUrl);
        return;
      }
      analyzingRef.current = true;
      setIsAnalyzing(true);
      setError(null);
      setResult(null);
      setQuality(prepared.quality);
      setPreview(prepared.previewUrl);
      startAnalyzing();

      setAnalysisMessage("Enviando imagem e aguardando resposta da IA...");

      try {
        const isGeneral = mode === "general";
        const trimmedAsset = assetName.trim();
        const response = await analyze({
          mode,
          image: { data: prepared.data, mime: prepared.mime },
          market:
            isGeneral || !trimmedAsset
              ? null
              : { asset: trimmedAsset, symbol: trimmedAsset, timeframe: timeframe.trim() || undefined },
          capturedAt: prepared.capturedAt,
          quality: prepared.quality,
          risk,
          source: prepared.source,
        });
        setResult(response);
        setHistory(pushHistory(response, isGeneral ? "Geral" : trimmedAsset || "Auto"));
        setAnalysisMessage(response.simulated ? "Demonstracao concluida" : "Analise concluida");
        stopAnalyzing();
        playSignal(response.finalDecision, response.mode);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Falha na analise. Tente novamente.");
        setAnalysisMessage("Erro na analise");
        stopAnalyzing();
        playCue("error");
      } finally {
        analyzingRef.current = false;
        setIsAnalyzing(false);
      }
    },
    [mode, assetName, timeframe, risk, setPreview],
  );

  async function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (!file || analyzingRef.current || preparingRef.current) return;
    preparingRef.current = true;
    try {
      const prepared = await prepareImage(file);
      await runAnalysis(prepared);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel processar a imagem.");
      setAnalysisMessage("Imagem recusada");
      playCue("error");
    } finally {
      preparingRef.current = false;
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    void handleFiles(event.dataTransfer.files);
  }

  const captureVision = useCallback(async () => {
    const video = videoRef.current;
    if (!video || analyzingRef.current || preparingRef.current) return;
    preparingRef.current = true;
    try {
      const prepared = await captureFrame(video);
      await runAnalysis(prepared);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao capturar o quadro do Vision.");
      playCue("error");
    } finally {
      preparingRef.current = false;
    }
  }, [runAnalysis]);

  useEffect(() => {
    captureRef.current = captureVision;
  }, [captureVision]);

  useEffect(() => {
    if (!visionConnected || !autoVision) { setNextCaptureAt(null); return; }
    setNextCaptureAt(Date.now() + AUTO_VISION_INTERVAL_MS);
    const interval = window.setInterval(() => {
      captureRef.current();
      setNextCaptureAt(Date.now() + AUTO_VISION_INTERVAL_MS);
    }, AUTO_VISION_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [visionConnected, autoVision]);

  async function toggleVision() {
    setError(null);
    if (visionConnected) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setVisionConnected(false);
      setAutoVision(false);
      playCue("visionOff");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setVisionConnected(true);
      playCue("visionOn");
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        setVisionConnected(false);
        setAutoVision(false);
        streamRef.current = null;
      });
    } catch {
      setError("Compartilhamento de tela cancelado ou indisponivel neste navegador.");
      playCue("error");
    }
  }

  async function handleFeedback(id: string, outcome: FeedbackOutcome) {
    if (feedbackBusy) return;
    setFeedbackBusy(id);
    setFeedbackNotice("");
    let sync: "saved" | "off" | "error" = "error";
    try {
      sync = await sendFeedback(id, outcome);
    } catch {
      sync = "error";
    }
    const saved = setOutcome(id, outcome, sync);
    setHistory(saved.entries);
    setFeedbackNotice(!saved.persisted
      ? sync === "saved" ? "Avaliação salva na nuvem; armazenamento local indisponível." : "Não foi possível salvar a avaliação neste aparelho nem confirmar na nuvem."
      : sync === "saved" ? "Avaliação salva neste aparelho e sincronizada na nuvem."
      : sync === "off" ? "Avaliação salva apenas neste aparelho; memória na nuvem desativada."
      : "Avaliação salva neste aparelho; sincronização com a nuvem falhou. Você pode tentar de novo no histórico.");
    playCue(outcome === "gain" ? "feedbackGain" : outcome === "loss" ? "feedbackLoss" : "success");
    setFeedbackBusy(null);
  }

  function handleLogout() {
    clearToken();
    window.location.reload();
  }

  async function runHealthProbe() {
    if (probing) return;
    setProbing(true);
    setError(null);
    try {
      const probe = await probeHealth();
      setHealthResult(probe);
      const allOk =
        Object.values(probe.probe?.providers ?? {}).every((p) => p.ok) &&
        (probe.probe?.memory.enabled ? probe.probe.memory.ok : true);
      playCue(allOk ? "success" : "error");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao testar os provedores.");
      playCue("error");
    } finally {
      setProbing(false);
    }
  }

  const closeSidebar = useCallback(() => {
    setSidebarOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeSidebar();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [sidebarOpen, closeSidebar]);

  const providersOn = status
    ? [status.providers.google, status.providers.groq, status.providers.openrouter].filter(Boolean).length
    : 0;
  const iaActive = providersOn > 0;
  const systemReady = iaActive || visionConnected;
  const pillLabel = visionConnected
    ? "Vision ativo"
    : iaActive
      ? "IA ativa"
      : status?.demo
        ? "Demonstracao"
        : "Sem IA";
  const pillClass = systemReady ? "connected" : status?.demo ? "warn" : "";
  const systemLabel = error
    ? "Atencao"
    : status?.demo
      ? "Demonstracao"
      : iaActive
        ? "IA ativa"
        : visionConnected
          ? "Vision ativo"
          : "Pronto";
  const sparkPoints = sparklinePoints(stats.trend);
  const assetLabel = mode === "general" ? "Geral" : assetName.trim() || "Auto";

  return (
    <>
      <div className={`splash ${splashReady ? "hidden" : ""}`} aria-hidden={splashReady}>
        <div className="splash-inner">
          <span className="logo-mark" />
          <span className="brand-name">NEURYX.IA</span>
          <span className="loader" />
        </div>
      </div>

      <video ref={videoRef} className="vision-video-hidden" muted playsInline aria-hidden />

      <main className="app-shell">
        <section className="dashboard-frame" aria-label="Painel NEURYX.IA">
          <header className="topbar">
            <div className="brand-lockup" aria-label="NEURYX.IA">
              <span className="logo-mark" />
              <span className="brand-name">NEURYX.IA</span>
            </div>

            <div className={`status-pill ${pillClass}`}>
              <span className="status-dot" />
              {pillLabel}
            </div>

            <div className="topbar-actions">
              <ClockWidget timeZone={timeZone} use24h={use24h} />
              <button
                className={`menu-button sound-toggle ${soundOn ? "on" : "off"}`}
                type="button"
                aria-label={soundOn ? "Desativar sons" : "Ativar sons"}
                aria-pressed={soundOn}
                title={soundOn ? "Sons ativados — clique para silenciar" : "Sons desativados — clique para ativar"}
                onClick={toggleSound}
              >
                {soundOn ? <Volume2 size={22} /> : <VolumeX size={22} />}
              </button>
              <button
                ref={menuButtonRef}
                className="menu-button"
                type="button"
                aria-label={sidebarOpen ? "Fechar menu" : "Abrir menu"}
                aria-expanded={sidebarOpen}
                aria-controls="painel-lateral"
                onClick={() => setSidebarOpen((open) => !open)}
              >
                {sidebarOpen ? <X size={24} /> : <Menu size={24} />}
              </button>
            </div>
          </header>

          <div
            className={`mobile-overlay ${sidebarOpen ? "show" : ""}`}
            onClick={closeSidebar}
            aria-hidden="true"
          />

          <div className="main-grid">
            <aside id="painel-lateral" className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="Menu lateral" aria-hidden={!sidebarOpen}>
              <div className="sidebar-section">
                <div className="sidebar-heading">
                  <span className="section-label">Modo de analise</span>
                  <button className="sidebar-close" type="button" aria-label="Fechar menu" onClick={closeSidebar}><X size={18} /></button>
                </div>
                <div className="mode-toggle" role="tablist" aria-label="Modo de analise">
                  <button
                    className={`mode-option ${mode === "market" ? "active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={mode === "market"}
                    onClick={() => { setMode("market"); closeSidebar(); }}
                  >
                    <BarChart3 size={16} /> Sinal
                  </button>
                  <button
                    className={`mode-option ${mode === "general" ? "active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={mode === "general"}
                    onClick={() => { setMode("general"); closeSidebar(); }}
                  >
                    <Eye size={16} /> Descrição
                  </button>
                </div>

                {mode === "market" ? (
                  <div className="context-fields">
                    <label className="context-field">
                      <span>Ativo (opcional)</span>
                      <input
                        type="text"
                        value={assetName}
                        maxLength={40}
                        placeholder="Ex.: NZD/CHF, BTC/USD"
                        onChange={(event) => setAssetName(event.target.value)}
                      />
                    </label>
                    <label className="context-field">
                      <span>Timeframe (opcional)</span>
                      <input
                        type="text"
                        value={timeframe}
                        maxLength={12}
                        placeholder="Ex.: M1, M5, H1"
                        onChange={(event) => setTimeframe(event.target.value)}
                      />
                    </label>
                    <p className="field-hint">Em branco? A IA detecta pelo grafico.</p>
                  </div>
                ) : (
                  <p className="field-hint mode-hint">
                    Descrição só descreve a imagem, <strong>não dá sinal</strong>. Para COMPRA/VENDA, use a aba <strong>Sinal</strong>.
                  </p>
                )}

                <div className="divider" />

                <span className="section-label">Configuracoes</span>
                <div className="settings-list">
                  <label className="setting-row">
                    <Zap size={18} />
                    <span>Perfil de risco</span>
                    <select value={risk} onChange={(event) => setRisk(event.target.value as RiskProfile)}>
                      <option value="conservative">Conservador</option>
                      <option value="moderate">Moderado</option>
                      <option value="aggressive">Agressivo</option>
                    </select>
                  </label>
                  <label className="setting-row">
                    <Clock3 size={18} />
                    <span>Formato 24 horas</span>
                    <input
                      type="checkbox"
                      checked={use24h}
                      onChange={(event) => setUse24h(event.target.checked)}
                    />
                  </label>
                  <label className="setting-row">
                    <Timer size={18} />
                    <span>Fuso horario</span>
                    <select value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
                      <option value="America/Sao_Paulo">Brasilia</option>
                      <option value="America/Manaus">Manaus</option>
                      <option value="America/New_York">Nova York</option>
                      <option value="Europe/London">Londres</option>
                      <option value="Asia/Tokyo">Toquio</option>
                    </select>
                  </label>
                  <button
                    className="setting-row action-row"
                    type="button"
                    disabled={probing}
                    onClick={() => void runHealthProbe()}
                  >
                    <Activity size={18} />
                    <span>{probing ? "Testando IAs..." : "Testar IAs"}</span>
                  </button>
                  <button className="setting-row logout-row" type="button" onClick={handleLogout}>
                    <LogOut size={18} />
                    <span>Sair da sessao</span>
                  </button>
                </div>

                {healthResult?.probe && (
                  <div className="health-probe" aria-label="Resultado do teste de IAs">
                    {Object.entries(healthResult.probe.providers).map(([name, probe]) => (
                      <div key={name} className={`health-row ${probe.ok ? "ok" : "fail"}`}>
                        <span className="health-name">{name}</span>
                        <span className="health-status">
                          {probe.ok ? `OK (${probe.ms}ms)` : "FALHOU"}
                        </span>
                        {!probe.ok && probe.error && (
                          <span className="health-error">{probe.error}</span>
                        )}
                      </div>
                    ))}
                    <div className={`health-row ${healthResult.probe.memory.ok ? "ok" : "fail"}`}>
                      <span className="health-name">memoria</span>
                      <span className="health-status">
                        {healthResult.probe.memory.enabled
                          ? healthResult.probe.memory.ok
                            ? "Supabase OK"
                            : "FALHOU"
                          : "local"}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <section className="memory-panel" aria-label="Histórico e desempenho">
                <h2 className="memory-title">Histórico e desempenho</h2>
                <p className="memory-caption">
                  {stats.rated > 0
                    ? `Avaliações neste aparelho (${stats.rated})`
                    : "Avalie análises para acompanhar resultados"}
                </p>
                <div className="memory-row">
                  <strong className="memory-value">
                    {stats.accuracy !== null ? `${stats.accuracy}%` : "--"}
                  </strong>
                  <svg className="sparkline" viewBox="0 0 120 44" role="img" aria-label="Evolucao da precisao">
                    {sparkPoints ? (
                      <polyline points={sparkPoints} fill="none" stroke="rgba(255,113,128,.78)" strokeWidth="2" />
                    ) : (
                      <line x1="2" y1="40" x2="118" y2="40" stroke="rgba(255,255,255,.14)" strokeWidth="2" />
                    )}
                  </svg>
                </div>
                <p className="memory-caption memory-counts">
                  {stats.gains} acerto{stats.gains === 1 ? "" : "s"} · {stats.losses} erro{stats.losses === 1 ? "" : "s"} ·{" "}
                  {stats.total} analise{stats.total === 1 ? "" : "s"}
                </p>
                {stats.rated > 0 && stats.rated < 30 && <p className="field-hint">Amostra pequena: o percentual ainda é instável.</p>}
                <div className="memory-risk-list" aria-label="Precisao por perfil de risco">
                  {riskStats.map((row) => (
                    <div key={row.risk} className={`memory-risk-row ${row.risk}`}>
                      <span className="memory-risk-name">{RISK_LABEL[row.risk]}</span>
                      <span className="memory-risk-value">
                        {row.accuracy !== null ? `${row.accuracy}%` : "--"}
                        <span className="memory-risk-count">{row.rated > 0 ? ` (${row.rated})` : ""}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </aside>

            <section className="workspace">
              <div className="hero-panel">
                <div className="hero-content">
                  <div className="display-brand">
                    <span className="hero-eyebrow">{mode === "general" ? "Descrição · sem sinal" : `Sinal · ${assetLabel}`}</span>
                    <h1 className="display-title">Analise de grafico com IA</h1>
                    <p className="display-subtitle">
                      Envie um print do grafico ou use o Vision ao vivo. Perfil {RISK_LABEL[risk].toLowerCase()}.
                    </p>
                  </div>

                  {mode === "general" && (
                    <div className="mode-notice" role="alert">
                      <AlertTriangle size={18} />
                      <span>
                        O modo <strong>Descrição</strong> não gera sinal de compra/venda.
                      </span>
                      <button type="button" className="mode-notice-action" onClick={() => setMode("market")}>
                        Analisar o gráfico com sinal
                      </button>
                    </div>
                  )}

                  <label
                    className={`upload-zone ${dragging ? "dragging" : ""}`}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={handleDrop}
                  >
                    <input
                      ref={inputRef}
                      className="upload-input"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={isAnalyzing}
                      onChange={(event: ChangeEvent<HTMLInputElement>) => {
                        void handleFiles(event.target.files);
                        event.target.value = "";
                      }}
                    />
                    <span className="upload-inner">
                      {previewUrl ? (
                        <img className="preview-image" src={previewUrl} alt="Imagem analisada" />
                      ) : (
                        <>
                          <UploadCloud className="upload-icon" size={72} strokeWidth={1.4} />
                          <span className="upload-copy">
                            {isAnalyzing ? "Processando imagem..." : "Clique ou arraste o print do grafico"}
                          </span>
                          <span className="upload-meta">PNG, JPG ou WEBP ate 10MB</span>
                        </>
                      )}
                      <span className={`analysis-state ${error ? "error" : ""}`}>{error ?? analysisMessage}</span>
                    </span>
                  </label>

                  <div className="or-divider">ou</div>

                  <button className="vision-button" type="button" onClick={toggleVision}>
                    <Eye size={22} />
                    {visionConnected ? "Desligar Vision ao vivo" : "Ligar Vision ao vivo"}
                  </button>

                  {visionConnected && (
                    <div className="vision-controls">
                      <button
                        className="capture-button"
                        type="button"
                        disabled={isAnalyzing}
                        onClick={captureVision}
                      >
                        <Camera size={19} />
                        {isAnalyzing ? "Analisando quadro..." : "Capturar e analisar agora"}
                      </button>
                      <label className="setting-row auto-vision-row">
                        <Zap size={17} />
                        <AutoVisionCountdown nextCaptureAt={nextCaptureAt} />
                        <input
                          type="checkbox"
                          checked={autoVision}
                          onChange={(event) => setAutoVision(event.target.checked)}
                        />
                      </label>
                    </div>
                  )}

                  <div className="privacy-note">
                    <span className="lock-icon">
                      <Lock size={15} />
                    </span>
                    A captura é enviada ao provedor de IA para análise. Prefira compartilhar apenas o gráfico.
                  </div>

                  {result && (
                    <section
                      className={`result-panel ${
                        result.finalDecision === "COMPRA"
                          ? "tone-buy"
                          : result.finalDecision === "VENDA"
                            ? "tone-sell"
                            : "tone-neutral"
                      }`}
                      aria-label="Resultado da analise"
                    >
                      <div className="decision-line">
                        <div
                          className="score-ring"
                          style={{ "--score": result.confidence, "--ring-color": decisionColor(result.finalDecision) } as CSSProperties}
                        >
                          <span className="score-value">{result.confidence}%</span>
                          <span className="score-caption">confianca</span>
                        </div>
                        <div className="decision-copy">
                          <span className="decision-eyebrow">Sinal</span>
                          <h2 className={decisionClass(result.finalDecision)}>{result.finalDecision}</h2>
                          {typeof result.score === "number" && (
                            <div className="score-note">
                              <span className="score-note-value">{result.score}/10</span>
                              {result.category && <span className="score-note-category">{result.category}</span>}
                            </div>
                          )}
                          <p>{result.summary}</p>
                          <div className="result-meta">
                            <span className={`mode-badge ${result.mode === "general" ? "general" : ""}`}>
                              {result.mode === "general" ? "Sem sinal" : assetLabel}
                            </span>
                            {result.risk && (
                              <span className={`risk-badge ${result.risk}`}>{RISK_LABEL[result.risk]}</span>
                            )}
                            <span>{result.provider.name}/{result.provider.model}</span>
                            <span>{(result.tookMs / 1000).toFixed(1)}s</span>
                            <span>Análise às {formatTime(result.analyzedAt)}</span>
                            {result.simulated && <span className="simulated-badge">SIMULADO</span>}
                          </div>
                        </div>
                      </div>

                      <FreshnessBanner key={result.id} result={result} visionConnected={visionConnected} isAnalyzing={isAnalyzing} onCapture={captureVision} />
                      <p className="confidence-note">Confiança é a estimativa da IA sobre a leitura, não uma probabilidade comprovada de acerto.</p>

                      {result.indicators && Object.keys(result.indicators).length > 0 && (
                        <div className="indicators-grid">
                          {Object.entries(result.indicators).map(([key, value]) => (
                            <div key={key} className="indicator-chip">
                              <span className="indicator-key">{key}</span>
                              <span className="indicator-val">{value}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {result.scoreBreakdown &&
                        (result.scoreBreakdown.positives.length > 0 || result.scoreBreakdown.penalties.length > 0) && (
                          <div className="result-section">
                            <span className="result-section-title">Pontuação · método Jarvis</span>
                            <div className="score-breakdown">
                              {result.scoreBreakdown.positives.map((item) => (
                                <span key={item.key} className="score-tag positive">
                                  +{item.points} · {item.label}
                                </span>
                              ))}
                              {result.scoreBreakdown.penalties.map((item) => (
                                <span key={item.key} className="score-tag negative">
                                  {item.points} · {item.label}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                      {result.reasons.length > 0 && (
                        <div className="result-section">
                          <span className="result-section-title">Leitura tecnica</span>
                          <ul className="reasons">
                            {result.reasons.map((reason) => (
                              <li key={reason}>
                                <Check size={17} color="var(--green)" />
                                {reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {result.findings && result.findings.length > 0 && (
                        <div className="result-section">
                          <span className="result-section-title">Observacoes</span>
                          <ul className="reasons">
                            {result.findings.map((finding) => (
                              <li key={finding}>
                                <Check size={17} color="#72a8ff" />
                                {finding}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {result.risks.length > 0 && (
                        <div className="result-section">
                          <span className="result-section-title">Riscos</span>
                          <ul className="reasons risks">
                            {result.risks.map((riskItem) => (
                              <li key={riskItem}>
                                <AlertTriangle size={17} color="#f2a43b" />
                                {riskItem}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {result.gateReasons.length > 0 && (
                        <div className="result-section">
                          <span className="result-section-title">Porta de decisao</span>
                          <ul className="reasons gate">
                            {result.gateReasons.map((reason) => (
                              <li key={reason}>
                                <ShieldCheck size={17} color="#72a8ff" />
                                {reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <p className="verifier-note">
                        Verificação: {result.verifierStatus === "agreed" ? "concordou" : result.verifierStatus === "disagreed" ? "discordou" : result.verifierStatus === "unavailable" ? "indisponível" : result.verifierStatus === "disabled" ? "desativada" : result.verifierStatus === "not_needed" ? "não realizada para este resultado" : result.verifier ? (result.verifier.ok ? "concordou" : "discordou") : "não informada"}
                        {result.verifier ? " · mesmo modelo da análise" : ""}
                        {result.verifier?.note ? ` — ${result.verifier.note}` : ""}
                      </p>
                      <p className="verifier-note">Memória da análise: {result.memory === "saved" ? "salva na nuvem" : result.memory === "off" ? "somente neste aparelho" : "falha na nuvem; histórico local"}.</p>
                      <div className="feedback-actions">
                        <span className="feedback-question">Como foi o resultado?</span>
                        {([ ["gain", "Acertou"], ["loss", "Errou"], ["skip", "Não operei"] ] as const).map(([outcome, label]) => (
                          <button key={outcome} className={`feedback-button ${currentOutcome === outcome ? "selected" : ""}`} type="button"
                            disabled={Boolean(feedbackBusy)} onClick={() => void handleFeedback(result.id, outcome)}>{label}</button>
                        ))}
                        {currentOutcome && <span className="feedback-saved">Você pode corrigir a avaliação.</span>}
                      </div>
                      {feedbackNotice && <p className="feedback-notice" role="status">{feedbackNotice}</p>}

                      <p className="disclaimer">{result.disclaimer}</p>
                    </section>
                  )}
                </div>
              </div>

              <div className="metrics-row" aria-label="Indicadores do sistema">
                <article className="metric-tile">
                  <span className="metric-icon">
                    <ImageIcon size={22} />
                  </span>
                  <span>
                    <span className="metric-label">Qualidade da imagem</span>
                    <span className={`metric-value ${quality ? "good" : ""}`}>
                      {quality ? `${quality.score}%` : "--"}
                    </span>
                    <span className="metric-helper">
                      {quality ? `${quality.width}x${quality.height}` : "Aguardando imagem"}
                    </span>
                  </span>
                </article>

                <article className="metric-tile">
                  <span className="metric-icon">
                    <ShieldCheck size={22} />
                  </span>
                  <span>
                    <span className="metric-label">Confianca da analise</span>
                    <span className={`metric-value ${result ? "good" : ""}`}>
                      {result ? `${result.confidence}%` : "--"}
                    </span>
                    <span className="metric-helper">
                      {result ? result.finalDecision : "Aguardando analise"}
                    </span>
                  </span>
                </article>

                <article className="metric-tile">
                  <span className="metric-icon">
                    <Clock3 size={22} />
                  </span>
                  <span>
                    <span className="metric-label">Tempo de resposta</span>
                    <span className="metric-value">
                      {result ? `${(result.tookMs / 1000).toFixed(1)}s` : "--"}
                    </span>
                    <span className="metric-helper">
                      {result ? `${result.attempts.length} tentativa(s) de IA` : "Aguardando analise"}
                    </span>
                  </span>
                </article>

                <article className="metric-tile">
                  <span className="metric-icon green">
                    <BarChart3 size={22} />
                  </span>
                  <span>
                    <span className="metric-label">Status do sistema</span>
                    <span className={`metric-value ${systemReady ? "ready" : status?.demo ? "warn" : ""}`}>{systemLabel}</span>
                    <span className="metric-helper">
                      {providersOn > 0
                        ? `${providersOn} provedor(es) de IA`
                        : status?.demo
                          ? "Respostas simuladas"
                          : "Configure uma chave de IA"}
                    </span>
                  </span>
                </article>
              </div>

              {history.length > 0 && (
                <section className="history-panel" aria-label="Historico de analises">
                  <h2 className="history-title">
                    <HistoryIcon size={18} />
                    Historico recente
                  </h2>
                  {feedbackNotice && <p className="feedback-notice" role="status">{feedbackNotice}</p>}
                  <ul className="history-list">
                    {history.slice(0, historyExpanded ? 60 : 8).map((entry) => (
                      <li key={entry.id} className="history-item">
                        <span className="history-time">{formatTime(entry.at)}</span>
                        <span className="history-asset">{entry.asset}</span>
                        <span className={`history-decision ${decisionClass(entry.finalDecision)}`}>
                          {entry.finalDecision}
                        </span>
                        <span className="history-confidence">{entry.confidence}%</span>
                        <span className="history-outcome">
                          {entry.outcome === "gain" ? "✓ acerto" : entry.outcome === "loss" ? "✗ erro" : entry.outcome === "skip" ? "não operou" : "sem avaliação"}
                          {entry.feedbackSync === "saved" ? " · nuvem" : entry.feedbackSync === "error" ? " · sincronização pendente" : entry.outcome ? " · local" : ""}
                        </span>
                        <div className="history-actions" aria-label="Avaliar análise anterior">
                          {([ ["gain", "Acertou"], ["loss", "Errou"], ["skip", "Não operei"] ] as const).map(([outcome, label]) => (
                            <button key={outcome} type="button" disabled={Boolean(feedbackBusy)} aria-pressed={entry.outcome === outcome} onClick={() => void handleFeedback(entry.id, outcome)}>{label}</button>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {history.length > 8 && <button className="history-expand" type="button" onClick={() => setHistoryExpanded((value) => !value)}>{historyExpanded ? "Mostrar menos" : `Ver todas as ${history.length} análises`}</button>}
                </section>
              )}
            </section>
          </div>
        </section>
      </main>
    </>
  );
}
