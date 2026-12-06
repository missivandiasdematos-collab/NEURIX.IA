import type { AnalyzeRequest, AnalyzeResponse, AuthStatus, CaptureSource, FeedbackOutcome, ImageQuality } from "../types";

const TOKEN_KEY = "neuryx:access-token";
export const UNAUTHORIZED_EVENT = "neuryx:unauthorized";

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* armazenamento indisponivel */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* noop */
  }
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function parseError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    if (data.error) return data.error;
  } catch {
    /* corpo nao-JSON */
  }
  return `Falha na requisicao (HTTP ${response.status}).`;
}

function handleUnauthorized(response: Response): void {
  if (response.status === 401) {
    clearToken();
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }
}

export async function fetchStatus(): Promise<AuthStatus> {
  const response = await fetch("/api/auth", { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as AuthStatus;
}

export async function login(code: string): Promise<void> {
  const response = await fetch("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "login", code }),
  });
  if (!response.ok) throw new Error(await parseError(response));
  const data = (await response.json()) as { token: string };
  setToken(data.token);
}

export async function verifySession(): Promise<boolean> {
  const token = getToken();
  if (!token) return false;
  try {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "verify", token }),
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { ok: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

export async function analyze(payload: AnalyzeRequest): Promise<AnalyzeResponse> {
  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  handleUnauthorized(response);
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as AnalyzeResponse;
}

export async function sendFeedback(analysisId: string, outcome: FeedbackOutcome, note?: string): Promise<"saved" | "off" | "error"> {
  const response = await fetch("/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders() },
    body: JSON.stringify({ analysisId, outcome, note }),
  });
  handleUnauthorized(response);
  if (!response.ok) throw new Error(await parseError(response));
  const data = (await response.json()) as { memory?: string };
  return data.memory === "saved" || data.memory === "off" ? data.memory : "error";
}

export interface PreparedImage {
  data: string;
  mime: string;
  quality: ImageQuality;
  previewUrl: string;
  capturedAt: number;
  source: CaptureSource;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Nao foi possivel ler a imagem."));
    img.src = url;
  });
}

export function estimateQuality(width: number, height: number, bytes: number): number {
  const megapixels = (width * height) / 1_000_000;
  const sizeScore = Math.min(100, Math.round((megapixels / 1.4) * 100));
  const resolutionScore = width >= 900 && height >= 520 ? 100 : 62;
  const byteScore = bytes > 100_000 ? 100 : 72;
  const quality = Math.round(sizeScore * 0.45 + resolutionScore * 0.4 + byteScore * 0.15);
  return Math.max(38, Math.min(99, quality));
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Falha ao codificar a imagem."));
    reader.readAsDataURL(blob);
  });
}

/** Valida, mede qualidade e reduz a imagem para caber no limite da API. */
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("Formato invalido. Envie PNG, JPG ou WEBP.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Imagem acima de 10MB. Envie uma captura menor.");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (width < 640 || height < 360) {
      throw new Error("Imagem muito pequena. Envie uma captura com o grafico mais visivel.");
    }

    const quality: ImageQuality = { width, height, bytes: file.size, score: estimateQuality(width, height, file.size) };
    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(width, height));

    let data: string;
    let mime: string;
    if (scale === 1 && file.size <= 2_500_000) {
      data = await blobToBase64(file);
      mime = file.type;
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas indisponivel neste navegador.");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
      if (!blob) throw new Error("Falha ao reduzir a imagem.");
      data = await blobToBase64(blob);
      mime = "image/jpeg";
    }

    return {
      data,
      mime,
      quality,
      previewUrl: url,
      capturedAt: file.lastModified > 0 ? file.lastModified : Date.now(),
      source: "upload",
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/** Captura o quadro atual de um stream Vision e prepara para analise. */
export async function captureFrame(video: HTMLVideoElement): Promise<PreparedImage> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error("O stream Vision ainda nao entregou quadros.");

  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponivel neste navegador.");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("Falha ao capturar o quadro.");
  const data = await blobToBase64(blob);
  const previewUrl = URL.createObjectURL(blob);

  return {
    data,
    mime: "image/jpeg",
    quality: { width, height, bytes: blob.size, score: estimateQuality(width, height, blob.size) },
    previewUrl,
    capturedAt: Date.now(),
    source: "vision",
  };
}

export interface ProviderProbe {
  ok: boolean;
  model: string;
  ms: number;
  error?: string;
  sample?: string;
}

export interface HealthProbeResult {
  gateEnabled: boolean;
  providers: { google: boolean; groq: boolean; openrouter: boolean };
  memory: boolean;
  demo: boolean;
  verifier: boolean;
  routePlan: string[];
  probe?: {
    providers: Record<string, ProviderProbe>;
    memory: { enabled: boolean; ok?: boolean; status?: number; error?: string };
  };
}

/** Dispara o ping real nos provedores de IA (usa o token da sessao). */
export async function probeHealth(): Promise<HealthProbeResult> {
  const response = await fetch("/api/health?probe=1", {
    headers: { accept: "application/json", ...authHeaders() },
  });
  handleUnauthorized(response);
  if (!response.ok) throw new Error(await parseError(response));
  return (await response.json()) as HealthProbeResult;
}
