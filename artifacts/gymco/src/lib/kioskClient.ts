// Kiosk tablet client: device credential, signed offline queue and API calls.
// The credential never leaves this tablet except in the X-Kiosk-Device header.

const API = `${import.meta.env.BASE_URL}api`;
const DEVICE_KEY = "iconic-kiosk-device:v1";
const QUEUE_KEY = "iconic-kiosk-queue:v1";
export const KIOSK_APP_VERSION = "kiosk-1.0";

export type KioskMode = "member" | "staff";
export type StoredDevice = { deviceId: number; credential: string; signingKey: string; gymName: string; name: string };
export type QueuedScan = { localId: string; token: string; mode: KioskMode; scannedAt: string; signature: string };
export type ScanResult = {
  result: "accepted" | "rejected" | "duplicate";
  action: "check_in" | "check_out" | null;
  subjectType: KioskMode | null;
  displayName: string | null;
  staffCategory?: string | null;
  reasonCode?: string;
  message: string;
  at: string;
};

export class KioskHttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export function loadDevice(): StoredDevice | null {
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDevice;
    return typeof parsed?.credential === "string" && typeof parsed.signingKey === "string" ? parsed : null;
  } catch {
    return null;
  }
}
export function saveDevice(device: StoredDevice) { localStorage.setItem(DEVICE_KEY, JSON.stringify(device)); }
export function forgetDevice() {
  localStorage.removeItem(DEVICE_KEY);
  localStorage.removeItem(QUEUE_KEY);
}

export function loadQueue(): QueuedScan[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((q) => q && typeof q.localId === "string") : [];
  } catch {
    return [];
  }
}
function saveQueue(queue: QueuedScan[]) { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); }

export function newLocalId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(key: string, payload: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Signs and stores a scan taken while the server was unreachable. */
export async function enqueueOffline(device: StoredDevice, token: string, mode: KioskMode, localId: string, scannedAt: Date) {
  const iso = scannedAt.toISOString();
  const signature = await hmacHex(device.signingKey, [device.deviceId, localId, mode, iso, token].join("|"));
  const queue = loadQueue();
  if (!queue.some((q) => q.localId === localId)) queue.push({ localId, token, mode, scannedAt: iso, signature });
  saveQueue(queue.slice(-2000));
}

async function call<T>(path: string, init: RequestInit & { device?: StoredDevice } = {}): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.device) headers["x-kiosk-device"] = init.device.credential;
  const res = await fetch(`${API}${path}`, { ...init, headers, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new KioskHttpError(res.status, body.error ?? "Request failed", body.code);
  return body as T;
}

export const kioskApi = {
  pair: (code: string) => call<{ deviceId: number; credential: string; signingKey: string; name: string; gymName: string }>(
    "/kiosk/pair", { method: "POST", body: JSON.stringify({ code }) }),
  device: (device: StoredDevice) => call<{ deviceId: number; name: string; gymId: number; gymName: string; faceEnabled?: boolean; serverTime: string }>(
    "/kiosk/device", { device }),
  heartbeat: (device: StoredDevice, cameraStatus: string, queueBacklog: number) => call<{ ok: boolean }>(
    "/kiosk/heartbeat", { method: "POST", device, body: JSON.stringify({ cameraStatus, queueBacklog, appVersion: KIOSK_APP_VERSION }) }),
  scan: (device: StoredDevice, token: string, mode: KioskMode, localId: string) => call<ScanResult>(
    "/kiosk/scan", { method: "POST", device, body: JSON.stringify({ token, mode, localId }) }),
  faceChallenge: (device: StoredDevice) => call<{ token: string; steps: ("blink" | "turn")[]; expiresAt: string }>(
    "/kiosk/face/challenge", { method: "POST", device, body: "{}" }),
  faceIdentify: (device: StoredDevice, body: { challenge: string; probes: number[][]; liveness: unknown }) => call<ScanResult>(
    "/kiosk/face/identify", { method: "POST", device, body: JSON.stringify(body) }),
  faceEvent: (device: StoredDevice, code: "face_multiple" | "face_liveness_failed") => call<{ ok: boolean }>(
    "/kiosk/face/event", { method: "POST", device, body: JSON.stringify({ code }) }),
};

/** Uploads the offline queue. Entries leave the queue only once the server answers for them. */
export async function syncQueue(device: StoredDevice): Promise<number> {
  const queue = loadQueue();
  if (!queue.length) return 0;
  const batch = queue.slice(0, 200);
  const { results } = await call<{ results: { localId: string }[] }>(
    "/kiosk/sync", { method: "POST", device, body: JSON.stringify({ items: batch }) });
  const done = new Set(results.map((r) => r.localId));
  saveQueue(loadQueue().filter((q) => !done.has(q.localId)));
  return done.size;
}

/** Network failures (not server rejections) are the only reason to queue. */
export function isNetworkFailure(error: unknown): boolean {
  return !(error instanceof KioskHttpError) || error.status >= 500;
}
