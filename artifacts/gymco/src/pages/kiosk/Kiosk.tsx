import { useCallback, useEffect, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { Camera, CameraOff, CheckCircle2, CloudOff, Expand, Loader2, RefreshCcw, ShieldAlert, UserRound, BadgeCheck, XCircle, Clock3 } from "lucide-react";
import {
  KioskHttpError, enqueueOffline, forgetDevice, isNetworkFailure, kioskApi, loadDevice, loadQueue,
  newLocalId, saveDevice, syncQueue, type KioskMode, type ScanResult, type StoredDevice,
} from "@/lib/kioskClient";
import { useFaceRecognition, type FaceUiState } from "./useFaceRecognition";
import "./kiosk.css";

const BASE = import.meta.env.BASE_URL;
type CameraState = "starting" | "ok" | "error" | "denied" | "unavailable";

function usePwaShell() {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = "Iconic Fitness Kiosk";
    const link = document.createElement("link");
    link.rel = "manifest";
    link.href = `${BASE}kiosk.webmanifest`;
    document.head.appendChild(link);
    const theme = document.createElement("meta");
    theme.name = "theme-color";
    theme.content = "#ffffff";
    document.head.appendChild(theme);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(`${BASE}kiosk-sw.js`, { scope: `${BASE}kiosk` }).catch(() => undefined);
    }
    return () => {
      document.title = prevTitle;
      link.remove();
      theme.remove();
    };
  }, []);
}

function Brand({ branch }: { branch?: string }) {
  return (
    <div className="kiosk-brand">
      <img src={`${BASE}logo.svg`} alt="Iconic Fitness" />
      {branch && <div className="kiosk-branch" data-testid="text-kiosk-branch">{branch}</div>}
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="kiosk-clock" data-testid="text-kiosk-clock">
      <div className="kiosk-time">{now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</div>
      <div className="kiosk-date">{now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" })}</div>
    </div>
  );
}

export default function Kiosk() {
  usePwaShell();
  const [device, setDevice] = useState<StoredDevice | null>(() => loadDevice());
  const [notice, setNotice] = useState<string | null>(null);
  if (!device) {
    return <PairScreen notice={notice} onPaired={(d) => { saveDevice(d); setNotice(null); setDevice(d); }} />;
  }
  return <KioskScreen device={device} onUnpaired={(message) => { forgetDevice(); setNotice(message); setDevice(null); }} />;
}

function PairScreen({ notice, onPaired }: { notice: string | null; onPaired: (d: StoredDevice) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await kioskApi.pair(code);
      onPaired({ deviceId: r.deviceId, credential: r.credential, signingKey: r.signingKey, gymName: r.gymName, name: r.name });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pairing failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="kiosk-root kiosk-pair">
      <Brand />
      <form className="kiosk-pair-card" onSubmit={submit}>
        <h1>Set up this attendance kiosk</h1>
        <p>An admin creates a one-time pairing code in Central Panel → Kiosk attendance. Enter it below to link this tablet to its branch.</p>
        {notice && <div className="kiosk-alert" role="alert"><ShieldAlert className="h-5 w-5" />{notice}</div>}
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="PAIRING CODE"
          maxLength={16}
          autoFocus
          autoComplete="off"
          aria-label="Pairing code"
          data-testid="input-pairing-code"
        />
        {error && <div className="kiosk-error" role="alert">{error}</div>}
        <button type="submit" disabled={busy || code.trim().length < 6} data-testid="button-pair-kiosk">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : null} Pair this kiosk
        </button>
      </form>
    </main>
  );
}

function KioskScreen({ device, onUnpaired }: { device: StoredDevice; onUnpaired: (message: string) => void }) {
  const [branch, setBranch] = useState(device.gymName);
  const [mode, setMode] = useState<KioskMode>("member");
  const [camera, setCamera] = useState<CameraState>("starting");
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(() => loadQueue().length);
  const [result, setResult] = useState<(ScanResult & { offline?: boolean }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [faceEnabled, setFaceEnabled] = useState(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const busyRef = useRef(false);
  const lastTokenRef = useRef<{ token: string; at: number } | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastFrameRef = useRef(0);
  const restartingRef = useRef(false);
  const retryRef = useRef(0);
  const cameraRef = useRef<CameraState>("starting");
  cameraRef.current = camera;

  const handleAuthFailure = useCallback((error: unknown) => {
    if (error instanceof KioskHttpError && error.status === 401) {
      onUnpaired(error.code === "revoked" ? "This kiosk was revoked by an admin. Pair it again with a new code." : "This kiosk needs to be paired again.");
      return true;
    }
    return false;
  }, [onUnpaired]);

  // Device check, heartbeat and offline sync.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const info = await kioskApi.device(device);
        if (stopped) return;
        setBranch(info.gymName);
        setFaceEnabled(!!info.faceEnabled);
        setOnline(true);
        if (loadQueue().length) await syncQueue(device);
        setQueued(loadQueue().length);
        await kioskApi.heartbeat(device, cameraRef.current, loadQueue().length);
      } catch (error) {
        if (!handleAuthFailure(error)) setOnline(false);
      }
    };
    void tick();
    const t = window.setInterval(tick, 30_000);
    const onOnline = () => void tick();
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      window.clearInterval(t);
      window.removeEventListener("online", onOnline);
    };
  }, [device, handleAuthFailure]);

  // Report camera changes right away so device health is current.
  useEffect(() => {
    if (camera === "starting") return;
    kioskApi.heartbeat(device, camera, loadQueue().length).catch(() => undefined);
  }, [camera, device]);

  // Staff mode is temporary: fall back to Member after 30 seconds.
  useEffect(() => {
    if (mode !== "staff") return;
    const t = window.setTimeout(() => setMode("member"), 30_000);
    return () => window.clearTimeout(t);
  }, [mode]);

  useEffect(() => {
    if (!result) return;
    const t = window.setTimeout(() => setResult(null), result.result === "accepted" ? 3500 : 5000);
    return () => window.clearTimeout(t);
  }, [result]);

  const onScan = useCallback(async (raw: string) => {
    const token = raw.trim();
    const now = Date.now();
    if (busyRef.current) return;
    if (lastTokenRef.current && lastTokenRef.current.token === token && now - lastTokenRef.current.at < 5000) return;
    lastTokenRef.current = { token, at: now };
    busyRef.current = true;
    setBusy(true);
    const scanMode = modeRef.current;
    const localId = newLocalId();
    const scannedAt = new Date();
    try {
      const r = await kioskApi.scan(device, token, scanMode, localId);
      setOnline(true);
      setResult(r);
      if (r.result === "accepted" && scanMode === "staff") setMode("member");
    } catch (error) {
      if (handleAuthFailure(error)) return;
      if (isNetworkFailure(error)) {
        await enqueueOffline(device, token, scanMode, localId, scannedAt);
        setQueued(loadQueue().length);
        setOnline(false);
        setResult({
          result: "accepted", action: null, subjectType: scanMode, displayName: null, offline: true,
          message: "Saved offline. It will be confirmed when the connection returns.", at: scannedAt.toISOString(),
        });
      } else {
        setResult({ result: "rejected", action: null, subjectType: null, displayName: null,
          message: error instanceof Error ? error.message : "Scan failed.", at: scannedAt.toISOString() });
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [device, handleAuthFailure]);

  // Camera with automatic recovery.
  const startCamera = useCallback(async () => {
    if (restartingRef.current) return;
    restartingRef.current = true;
    try {
      const existing = scannerRef.current;
      if (existing) {
        try { if (existing.isScanning) await existing.stop(); } catch { /* already stopped */ }
        try { existing.clear(); } catch { /* element gone */ }
      }
      setCamera("starting");
      const scanner = new Html5Qrcode("kiosk-camera", { verbose: false, formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: facing },
        { fps: 10, qrbox: (w: number, h: number) => { const s = Math.floor(Math.min(w, h) * 0.75); return { width: s, height: s }; } },
        (text: string) => { lastFrameRef.current = Date.now(); void onScan(text); },
        () => { lastFrameRef.current = Date.now(); },
      );
      lastFrameRef.current = Date.now();
      retryRef.current = 0;
      setCamera("ok");
    } catch (error) {
      const name = (error as { name?: string })?.name ?? String(error);
      const state: CameraState = /NotAllowed|Permission/i.test(name) ? "denied" : /NotFound|Overconstrained/i.test(name) ? "unavailable" : "error";
      setCamera(state);
      retryRef.current += 1;
    } finally {
      restartingRef.current = false;
    }
  }, [facing, onScan]);

  useEffect(() => {
    void startCamera();
    return () => {
      const s = scannerRef.current;
      scannerRef.current = null;
      if (s) void s.stop().catch(() => undefined).finally(() => { try { s.clear(); } catch { /* noop */ } });
    };
  }, [startCamera]);

  useEffect(() => {
    const t = window.setInterval(() => {
      const state = cameraRef.current;
      if (state === "ok" && Date.now() - lastFrameRef.current > 15_000) void startCamera();
      else if (state !== "ok" && state !== "starting") {
        const backoff = Math.min(30_000, 3000 * 2 ** Math.max(0, retryRef.current - 1));
        if (Date.now() - lastFrameRef.current > backoff) { lastFrameRef.current = Date.now(); void startCamera(); }
      }
    }, 5000);
    const onVisible = () => { if (document.visibilityState === "visible" && cameraRef.current !== "ok") void startCamera(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [startCamera]);

  const face = useFaceRecognition({
    device,
    enabled: faceEnabled && online && camera === "ok",
    paused: busy || !!result,
    onResult: (r) => { setOnline(true); setResult(r); },
    onError: (error) => {
      if (handleAuthFailure(error)) return;
      if (isNetworkFailure(error)) setOnline(false);
    },
  });

  const cameraLabel: Record<CameraState, string> = {
    starting: "Camera starting", ok: "Camera ready", error: "Camera error — retrying",
    denied: "Camera blocked — allow camera access", unavailable: "No camera found — retrying",
  };

  return (
    <main className="kiosk-root" data-testid="kiosk-screen">
      <header className="kiosk-header">
        <Brand branch={branch} />
        <Clock />
      </header>
      <div className="kiosk-status">
        <span className={`kiosk-pill ${camera === "ok" ? "ok" : camera === "starting" ? "wait" : "bad"}`} data-testid="status-camera">
          {camera === "ok" ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}{cameraLabel[camera]}
        </span>
        <span className={`kiosk-pill ${online ? "ok" : "bad"}`} data-testid="status-connection">
          {online ? <CheckCircle2 className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}{online ? "Online" : "Offline — scans are saved"}
        </span>
        {queued > 0 && <span className="kiosk-pill wait" data-testid="status-queue"><Clock3 className="h-4 w-4" />{queued} waiting to sync</span>}
        <span className="kiosk-actions">
          <button type="button" onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))} aria-label="Switch camera" data-testid="button-switch-camera"><RefreshCcw className="h-4 w-4" /></button>
          <button type="button" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)} aria-label="Full screen" data-testid="button-fullscreen"><Expand className="h-4 w-4" /></button>
        </span>
      </div>

      <div className="kiosk-modes" role="radiogroup" aria-label="Who is scanning">
        <button type="button" role="radio" aria-checked={mode === "member"} className={mode === "member" ? "active" : ""} onClick={() => setMode("member")} data-testid="button-mode-member">
          <UserRound className="h-6 w-6" /> Member
        </button>
        <button type="button" role="radio" aria-checked={mode === "staff"} className={mode === "staff" ? "active" : ""} onClick={() => setMode("staff")} data-testid="button-mode-staff">
          <BadgeCheck className="h-6 w-6" /> Staff
        </button>
      </div>

      <section className="kiosk-scan">
        <div className="kiosk-camera-frame">
          <div id="kiosk-camera" />
          {camera !== "ok" && (
            <div className="kiosk-camera-placeholder">
              {camera === "starting" ? <Loader2 className="h-10 w-10 animate-spin" /> : <CameraOff className="h-10 w-10" />}
              <span>{cameraLabel[camera]}</span>
            </div>
          )}
          {face.kind !== "off" && <FaceOverlay state={face} />}
          {busy && <div className="kiosk-busy"><Loader2 className="h-10 w-10 animate-spin" /></div>}
        </div>
        <p className="kiosk-hint">
          {face.kind !== "off" && face.kind !== "error" && <>Look at the camera to check in with your face, or<br /></>}
          {mode === "member" ? "Members: show your attendance QR from the Iconic Fitness app." : "Staff: show your QR from the staff portal (My HR profile)."}
          <br />Scan once to check in, scan again when you leave to check out.
        </p>
      </section>

      {result && (
        <div className={`kiosk-result ${result.offline ? "offline" : result.result}`} role="status" aria-live="assertive" data-testid="kiosk-result">
          {result.result === "rejected" ? <XCircle className="h-16 w-16" /> : result.offline ? <CloudOff className="h-16 w-16" /> : <CheckCircle2 className="h-16 w-16" />}
          <div className="kiosk-result-title">
            {result.offline ? "Saved offline"
              : result.result === "rejected" ? "Not recorded"
              : result.result === "duplicate" ? "Already recorded"
              : `${result.action === "check_out" ? "Goodbye" : "Welcome"}${result.displayName ? `, ${result.displayName}` : ""}`}
          </div>
          {result.result === "accepted" && result.action && (
            <div className="kiosk-result-action">
              {result.action === "check_in" ? "Checked in" : "Checked out"} at {new Date(result.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}
            </div>
          )}
          <div className="kiosk-result-message">{result.message}</div>
        </div>
      )}
    </main>
  );
}

function FaceOverlay({ state }: { state: FaceUiState }) {
  const text =
    state.kind === "loading" ? "Starting face recognition…"
    : state.kind === "error" ? state.message
    : state.kind === "searching" ? "Look at the camera"
    : state.kind === "adjust" ? state.message
    : state.kind === "multiple" ? "One person at a time, please"
    : state.kind === "challenge" ? state.message
    : state.kind === "checking" ? "Checking…"
    : "";
  const tone = state.kind === "multiple" || state.kind === "error" ? "bad" : state.kind === "challenge" || state.kind === "checking" ? "go" : "wait";
  return (
    <div className={`kiosk-face-overlay ${tone}`} aria-live="polite" data-testid="kiosk-face-overlay">
      <div className="kiosk-face-oval" />
      <div className="kiosk-face-text" data-testid="text-face-status">
        {state.kind === "challenge" && <span className="kiosk-face-progress" style={{ width: `${Math.round(state.progress * 100)}%` }} />}
        {text}
      </div>
    </div>
  );
}
