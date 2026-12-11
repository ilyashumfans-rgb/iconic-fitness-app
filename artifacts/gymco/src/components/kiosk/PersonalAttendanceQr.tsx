import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Loader2, QrCode, RefreshCcw } from "lucide-react";

const API = `${import.meta.env.BASE_URL}api`;

type Qr = { token: string; version: number; issuedAt: string };

/**
 * Personal attendance QR for the branch kiosk. The code holds only an opaque
 * signed reference; the kiosk server resolves it. Members authenticate with
 * their Clerk bearer token, staff with their portal session cookie.
 */
export function PersonalAttendanceQr({ kind, getToken }: { kind: "member" | "staff"; getToken?: () => Promise<string | null> }) {
  const [qr, setQr] = useState<Qr | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = kind === "staff" ? "/staff/attendance-qr" : "/attendance/kiosk-qr";

  const call = useCallback(async (path: string, method: "GET" | "POST") => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const bearer = getToken ? await getToken() : null;
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    const res = await fetch(`${API}${path}`, { method, headers, credentials: "include", cache: "no-store", body: method === "POST" ? "{}" : undefined });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? "Could not load your attendance QR.");
    return body as Qr;
  }, [getToken]);

  useEffect(() => {
    let cancelled = false;
    call(base, "GET").then((q) => { if (!cancelled) setQr(q); }).catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [base, call]);

  const rotate = async () => {
    if (!window.confirm("Create a new QR code? Your current code will stop working at every kiosk.")) return;
    setBusy(true);
    try { setQr(await call(`${base}/rotate`, "POST")); setError(null); } catch (e) {
      setError(e instanceof Error ? e.message : "Could not replace your QR.");
    } finally { setBusy(false); }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5" data-testid={`card-attendance-qr-${kind}`}>
      <div className="mb-3 flex items-center gap-2">
        <QrCode className="h-5 w-5 text-[#4f8f1d]" />
        <h3 className="font-semibold text-slate-900">Kiosk attendance QR</h3>
      </div>
      <div className="flex flex-wrap items-center gap-5">
        <div className="flex h-[184px] w-[184px] items-center justify-center rounded-lg border-4 border-[#7fc240] bg-white p-2">
          {qr ? <QRCodeSVG value={qr.token} size={160} level="M" data-testid="img-attendance-qr" />
            : error ? <span className="text-center text-xs text-red-600">{error}</span>
            : <Loader2 className="h-6 w-6 animate-spin text-slate-400" />}
        </div>
        <div className="max-w-sm space-y-2 text-sm text-slate-600">
          <p>Choose <strong>{kind === "staff" ? "Staff" : "Member"}</strong> on the branch kiosk and hold this code up to the camera. Scan once when you arrive and again when you leave.</p>
          <p>The code contains no personal details. If someone else has a copy, replace it.</p>
          {qr && <p className="text-xs text-slate-400">Version {qr.version}</p>}
          <button type="button" onClick={() => void rotate()} disabled={busy || !qr} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 disabled:opacity-50" data-testid={`button-rotate-qr-${kind}`}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />} Replace code
          </button>
        </div>
      </div>
    </div>
  );
}
