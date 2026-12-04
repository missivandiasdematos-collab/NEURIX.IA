import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bitcoin,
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
  X,
  Zap,
} from "lucide-react";
import { ChangeEvent, CSSProperties, DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnalyzeResponse, AuthStatus, Decision, FeedbackOutcome, ImageQuality, RiskProfile } from "../../types";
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
  accuracyStats,
  loadHistory,
  pushHistory,
  setOutcome,
  sparklinePoints,
  type HistoryEntry,
} from "../../lib/memory";

type Asset = {
  id: string;
  name: string;
  symbol: string;
  icon: "pulse" | "bitcoin" | "eth" | "sol" | "bnb" | "xrp";
};

const assets: Asset[] = [
  { id: "auto", name: "Grafico (auto)", symbol: "AUTO", icon: "pulse" },
  { id: "general", name: "Analise Geral", symbol: "GLOBAL", icon: "pulse" },
  { id: "bitcoin", name: "Bitcoin", symbol: "BTC", icon: "bitcoin" },
  { id: "ethereum", name: "Ethereum", symbol: "ETH", icon: "eth" },
  { id: "solana", name: "Solana", symbol: "SOL", icon: "sol" },
  { id: "bnb", name: "Binance Coin", symbol: "BNB", icon: "bnb" },
  { id: "xrp", name: "XRP", symbol: "XRP", icon: "xrp" },
];

const pipelineMessages = [
  "Validando imagem...",
  "Enviando para a IA...",
  "Identificando grafico...",
  "Detectando timeframe...",
  "Reconhecendo padroes...",
  "Mapeando suportes e resistencias...",
  "Calculando confluencias...",
  "Aplicando porta de decisao...",
];

const AUTO_VISION_INTERVAL_MS = 25_000;

function AssetIcon({ type }: { type: Asset["icon"] }) {
  if (type === "bitcoin") return <Bitcoin size={24} color="#f5a623" />;
  if (type === "pulse") return <Activity size={23} />;
  if (type === "eth") return <span className="coin-glyph">ETH</span>;
  if (type === "sol") return <span className="coin-glyph sol">SOL</span>;
  if (type === "bnb") return <span className="coin-glyph bnb">BNB</span>;
  return <span className="coin-glyph xrp">XRP</span>;
}

function formatClock(date: Date, use24h: boolean) {
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: !use24h,
  }).format(date);
}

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

function formatTime(at: number): string {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(new Date(at));
}

export function DerivShell() {
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<string | null>(null);
  const analyzingRef = useRef(false);
  const messageTimerRef = useRef<number | null>(null);
  const captureRef = useRef<() => void>(() => {});

  const [activeAssetId, setActiveAssetId] = useState("auto");
  const [risk, setRisk] = useState<RiskProfile>(() => {
    const saved = localStorage.getItem("neuryx:risk");
    return saved === "conservative" || saved === "aggressive" ? saved : "moderate";
  });
  const [now, setNow] = useState(() => new Date());
  const [timeZone, setTimeZone] = useState(
    () => localStorage.getItem("neuryx:timezone") ?? localStorage.getItem("dravon:timezone") ?? "America/Sao_Paulo",
  );
  const [use24h, setUse24h] = useState(
    () => (localStorage.getItem("neuryx:24h") ?? localStorage.getItem("dravon:24h")) !== "false",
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
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [healthResult, setHealthResult] = useState<HealthProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  const activeAsset = useMemo(
    () => assets.find((asset) => asset.id === activeAssetId) ?? assets[0],
    [activeAssetId],
  );
  const stats = useMemo(() => accuracyStats(history), [history]);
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

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    localStorage.setItem("neuryx:timezone", timeZone);
    localStorage.setItem("neuryx:24h", String(use24h));
    localStorage.setItem("neuryx:risk", risk);
  }, [timeZone, use24h, risk]);

  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (messageTimerRef.current) window.clearInterval(messageTimerRef.current);
    };
  }, []);

  const setPreview = useCallback((url: string) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreviewUrl(url);
  }, []);

  const runAnalysis = useCallback(
    async (prepared: PreparedImage) => {
      if (analyzingRef.current) return;
      analyzingRef.current = true;
      setIsAnalyzing(true);
      setError(null);
      setResult(null);
      setQuality(prepared.quality);
      setPreview(prepared.previewUrl);

      let messageIndex = 0;
      setAnalysisMessage(pipelineMessages[0]!);
      messageTimerRef.current = window.setInterval(() => {
        messageIndex = Math.min(messageIndex + 1, pipelineMessages.length - 1);
        setAnalysisMessage(pipelineMessages[messageIndex]!);
      }, 1600);

      try {
        const isGeneral = activeAsset.id === "general";
        const isAuto = activeAsset.id === "auto";
        const response = await analyze({
          mode: isGeneral ? "general" : "market",
          image: { data: prepared.data, mime: prepared.mime },
          market: isGeneral || isAuto ? null : { asset: activeAsset.name, symbol: activeAsset.symbol },
          capturedAt: prepared.capturedAt,
          quality: prepared.quality,
          risk,
          source: prepared.source,
        });
        setResult(response);
        setHistory(pushHistory(response, isGeneral ? "Geral" : isAuto ? "Auto" : activeAsset.symbol));
        setAnalysisMessage(response.simulated ? "Demonstracao concluida" : "Analise concluida");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Falha na analise. Tente novamente.");
        setAnalysisMessage("Erro na analise");
      } finally {
        if (messageTimerRef.current) {
          window.clearInterval(messageTimerRef.current);
          messageTimerRef.current = null;
        }
        analyzingRef.current = false;
        setIsAnalyzing(false);
      }
    },
    [activeAsset, risk, setPreview],
  );

  async function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (!file || analyzingRef.current) return;
    try {
      const prepared = await prepareImage(file);
      await runAnalysis(prepared);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel processar a imagem.");
      setAnalysisMessage("Imagem recusada");
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    void handleFiles(event.dataTransfer.files);
  }

  const captureVision = useCallback(() => {
    const video = videoRef.current;
    if (!video || analyzingRef.current) return;
    void captureFrame(video)
      .then((prepared) => runAnalysis(prepared))
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Falha ao capturar o quadro do Vision.");
      });
  }, [runAnalysis]);

  useEffect(() => {
    captureRef.current = captureVision;
  }, [captureVision]);

  useEffect(() => {
    if (!visionConnected || !autoVision) return;
    const interval = window.setInterval(() => captureRef.current(), AUTO_VISION_INTERVAL_MS);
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
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        setVisionConnected(false);
        setAutoVision(false);
        streamRef.current = null;
      });
    } catch {
      setError("Compartilhamento de tela cancelado ou indisponivel neste navegador.");
    }
  }

  async function handleFeedback(outcome: FeedbackOutcome) {
    if (!result || feedbackBusy || currentOutcome) return;
    setFeedbackBusy(true);
    try {
      await sendFeedback(result.id, outcome).catch(() => undefined);
      setHistory(setOutcome(result.id, outcome));
    } finally {
      setFeedbackBusy(false);
    }
  }

  function handleAssetChange(assetId: string) {
    setActiveAssetId(assetId);
    setSidebarOpen(false);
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
      setHealthResult(await probeHealth());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao testar os provedores.");
    } finally {
      setProbing(false);
    }
  }

  useEffect(() => {
    if (!sidebarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [sidebarOpen]);

  const timezoneLabel = getTimezoneLabel(timeZone);
  const statusText = visionConnected ? "Vision conectado" : "Vision desconectado";
  const providersOn = status
    ? [status.providers.google, status.providers.groq, status.providers.openrouter].filter(Boolean).length
    : 0;
  const systemLabel = error
    ? "Atencao"
    : status?.demo
      ? "Demonstracao"
      : providersOn > 0
        ? "IA ativa"
        : visionConnected
          ? "Vision ativo"
          : "Pronto";
  const sparkPoints = sparklinePoints(stats.trend);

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

            <div className={`status-pill ${visionConnected ? "connected" : ""}`}>
              <span className="status-dot" />
              {statusText}
            </div>

            <div className="topbar-actions">
              <div className="time-widget" aria-label="Relogio atual">
                <span className="time-icon">
                  <Clock3 size={20} />
                </span>
                <span>
                  <span className="time-value">{formatClock(now, use24h)}</span>
                  <span className="time-zone">Brasilia ({timezoneLabel})</span>
                </span>
              </div>
              <button
                className="menu-button"
                type="button"
                aria-label="Abrir menu"
                onClick={() => setSidebarOpen((open) => !open)}
              >
                <Menu size={24} />
              </button>
            </div>
          </header>

          <div
            className={`mobile-overlay ${sidebarOpen ? "show" : ""}`}
            onClick={() => setSidebarOpen(false)}
          />

          <div className="main-grid">
            <aside className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="Menu lateral">
              <div className="sidebar-section">
                <span className="section-label">Analise</span>
                <div className="asset-list">
                  {assets.map((asset) => (
                    <button
                      className={`asset-button ${asset.id === activeAssetId ? "active" : ""}`}
                      key={asset.id}
                      type="button"
                      onClick={() => handleAssetChange(asset.id)}
                    >
                      <span className="nav-icon">
                        <AssetIcon type={asset.icon} />
                      </span>
                      <span>
                        <span className="asset-title">{asset.name}</span>
                        <span className="asset-symbol">{asset.symbol}</span>
                      </span>
                    </button>
                  ))}
                </div>

                <div className="divider" />

                <span className="section-label">Configuracoes</span>
                <div className="settings-list">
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
                  <label className="setting-row">
                    <Zap size={18} />
                    <span>Perfil de risco</span>
                    <select value={risk} onChange={(event) => setRisk(event.target.value as RiskProfile)}>
                      <option value="conservative">Conservador</option>
                      <option value="moderate">Moderado</option>
                      <option value="aggressive">Agressivo</option>
                    </select>
                  </label>
                  <button
                    className="setting-row logout-row"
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

              <section className="memory-panel" aria-label="Memoria evolutiva">
                <h2 className="memory-title">Memoria Evolutiva</h2>
                <p className="memory-caption">
                  {stats.rated > 0
                    ? `Precisao real (${stats.rated} avaliada${stats.rated > 1 ? "s" : ""})`
                    : "Avalie analises para medir a precisao"}
                </p>
                <div className="memory-row">
                  <strong className="memory-value">
                    {stats.accuracy !== null ? `${stats.accuracy}%` : "--"}
                  </strong>
                  <svg className="sparkline" viewBox="0 0 120 44" role="img" aria-label="Evolucao da precisao">
                    {sparkPoints ? (
                      <polyline points={sparkPoints} fill="none" stroke="rgba(123,224,109,.78)" strokeWidth="2" />
                    ) : (
                      <line x1="2" y1="40" x2="118" y2="40" stroke="rgba(255,255,255,.14)" strokeWidth="2" />
                    )}
                  </svg>
                </div>
                <p className="memory-caption memory-counts">
                  {stats.gains} acerto{stats.gains === 1 ? "" : "s"} · {stats.losses} erro{stats.losses === 1 ? "" : "s"} ·{" "}
                  {stats.total} analise{stats.total === 1 ? "" : "s"}
                </p>
              </section>
            </aside>

            <section className="workspace">
              <div className="hero-panel">
                <div className="hero-content">
                  <div className="display-brand">
                    <h1 className="display-title">NEURYX.IA</h1>
                    <p className="display-subtitle">
                      Inteligencia artificial para analise de graficos
                    </p>
                  </div>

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
                          <UploadCloud className="upload-icon" size={84} strokeWidth={1.35} />
                          <span className="upload-copy">
                            {isAnalyzing ? "Processando imagem..." : "Clique ou arraste uma imagem para iniciar a analise"}
                          </span>
                          <span className="upload-meta">PNG, JPG ou WEBP ate 10MB</span>
                        </>
                      )}
                      <span className="analysis-state">{error ?? analysisMessage}</span>
                    </span>
                  </label>

                  <div className="or-divider">ou</div>

                  <button className="vision-button" type="button" onClick={toggleVision}>
                    <Eye size={25} />
                    {visionConnected ? "Desligar Analise Vision" : "Ligar Analise Vision"}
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
                        <span>Auto-analise a cada 25s</span>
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
                    Analise privada: a imagem vai direto da sua sessao para a IA, sem armazenamento publico
                  </div>

                  {result && (
                    <section className="result-panel" aria-label="Resultado da analise">
                      <div className="decision-line">
                        <div className="score-ring" style={{ "--score": result.confidence } as CSSProperties}>
                          <span className="score-value">{result.confidence}%</span>
                        </div>
                        <div className="decision-copy">
                          <h2 className={decisionClass(result.finalDecision)}>{result.finalDecision}</h2>
                          <p>{result.summary}</p>
                          <div className="result-meta">
                            <span className={`mode-badge ${result.mode === "general" ? "general" : ""}`}>
                              {result.mode === "general" ? "Modo geral" : activeAsset.id === "auto" ? "Mercado (auto)" : activeAsset.symbol}
                            </span>
                            {result.risk && (
                              <span className={`risk-badge ${result.risk}`}>
                                {result.risk === "conservative" ? "Conservador" : result.risk === "aggressive" ? "Agressivo" : "Moderado"}
                              </span>
                            )}
                            <span>
                              {result.provider.name}/{result.provider.model}
                            </span>
                            <span>{(result.tookMs / 1000).toFixed(1)}s</span>
                            {result.simulated && <span className="simulated-badge">SIMULADO</span>}
                          </div>
                        </div>
                      </div>

                      {result.reasons.length > 0 && (
                        <ul className="reasons">
                          {result.reasons.map((reason) => (
                            <li key={reason}>
                              <Check size={17} color="#7be06d" />
                              {reason}
                            </li>
                          ))}
                        </ul>
                      )}

                      {result.findings && result.findings.length > 0 && (
                        <ul className="reasons">
                          {result.findings.map((finding) => (
                            <li key={finding}>
                              <Check size={17} color="#72a8ff" />
                              {finding}
                            </li>
                          ))}
                        </ul>
                      )}

                      {result.risks.length > 0 && (
                        <ul className="reasons risks">
                          {result.risks.map((risk) => (
                            <li key={risk}>
                              <AlertTriangle size={17} color="#f2a43b" />
                              {risk}
                            </li>
                          ))}
                        </ul>
                      )}

                      {result.gateReasons.length > 0 && (
                        <ul className="reasons gate">
                          {result.gateReasons.map((reason) => (
                            <li key={reason}>
                              <ShieldCheck size={17} color="#72a8ff" />
                              {reason}
                            </li>
                          ))}
                        </ul>
                      )}

                      {result.verifier && (
                        <p className="verifier-note">
                          Verificador: {result.verifier.ok ? "concordou" : "discordou"}
                          {result.verifier.note ? ` — ${result.verifier.note}` : ""}
                        </p>
                      )}

                      <div className="feedback-actions">
                        <button
                          className={`feedback-button ${currentOutcome === "gain" ? "selected" : ""}`}
                          type="button"
                          disabled={feedbackBusy || Boolean(currentOutcome)}
                          onClick={() => void handleFeedback("gain")}
                        >
                          <Check className="feedback-icon" size={17} />
                          Acertou
                        </button>
                        <button
                          className={`feedback-button ${currentOutcome === "loss" ? "selected loss" : ""}`}
                          type="button"
                          disabled={feedbackBusy || Boolean(currentOutcome)}
                          onClick={() => void handleFeedback("loss")}
                        >
                          <X className="feedback-icon" size={17} />
                          Errou
                        </button>
                        {currentOutcome && (
                          <span className="feedback-saved">
                            Feedback registrado: {currentOutcome === "gain" ? "acerto" : "erro"}
                          </span>
                        )}
                      </div>

                      <p className="disclaimer">{result.disclaimer}</p>
                    </section>
                  )}
                </div>
              </div>

              <div className="metrics-row" aria-label="Indicadores do sistema">
                <article className="metric-tile">
                  <span className="metric-icon">
                    <ImageIcon size={23} />
                  </span>
                  <span>
                    <span className="metric-label">Qualidade da Imagem</span>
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
                    <ShieldCheck size={23} />
                  </span>
                  <span>
                    <span className="metric-label">Confianca da Analise</span>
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
                    <Clock3 size={23} />
                  </span>
                  <span>
                    <span className="metric-label">Tempo de Resposta</span>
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
                    <BarChart3 size={23} />
                  </span>
                  <span>
                    <span className="metric-label">Status do Sistema</span>
                    <span className="metric-value ready">{systemLabel}</span>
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
                  <ul className="history-list">
                    {history.slice(0, 8).map((entry) => (
                      <li key={entry.id} className="history-item">
                        <span className="history-time">{formatTime(entry.at)}</span>
                        <span className="history-asset">{entry.asset}</span>
                        <span className={`history-decision ${decisionClass(entry.finalDecision)}`}>
                          {entry.finalDecision}
                        </span>
                        <span className="history-confidence">{entry.confidence}%</span>
                        <span className="history-outcome">
                          {entry.outcome === "gain" ? "✓ acerto" : entry.outcome === "loss" ? "✗ erro" : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </section>
          </div>
        </section>
      </main>
    </>
  );
}
