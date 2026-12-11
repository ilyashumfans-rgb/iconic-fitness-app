import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { staffApi } from "@/lib/staffApi";
import { partnerApi } from "@/lib/partnerApi";
import {
  Loader2,
  ShieldCheck,
  Zap,
  QrCode,
  X,
  Mail,
  Lock,
  Sparkles,
} from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import { CrmLogo } from "@/components/CrmLogo";

export default function PartnerLogin() {
  const [, navigate] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [scanOpen, setScanOpen] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanErr, setScanErr] = useState<string | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const consumingRef = useRef(false);

  useEffect(() => {
    partnerApi
      .me()
      .then(() => navigate("/partner"))
      .catch(() => {});
  }, [navigate]);

  // If we land via URL ?token=... (e.g. user opens the QR with their phone
  // camera app), auto-consume it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("token");
    if (!t) return;
    consumingRef.current = true;
    partnerApi
      .qrLogin(t)
      .then(() => navigate("/partner"))
      .catch((e) =>
        setErr(e instanceof Error ? e.message : "QR sign-in failed"),
      );
  }, [navigate]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (email.includes("@")) {
        await partnerApi.login(email, password);
        navigate("/partner");
        return;
      }
      throw new Error("Invalid credentials");
    } catch (e) {
      // Branch staff accounts use the staff portal; accept their email or
      // username here too so staff are not blocked at the partner sign-in.
      try {
        await staffApi.login(email, password);
        navigate("/staff");
        return;
      } catch {
        // Report the original partner sign-in error below.
      }
      setErr(e instanceof Error ? e.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  async function stopScanner() {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
      } catch {}
      try {
        scannerRef.current.clear();
      } catch {}
      scannerRef.current = null;
    }
  }

  async function openScanner() {
    setScanErr(null);
    setScanOpen(true);
    // Wait for the modal DOM node to mount, then start camera.
    setTimeout(async () => {
      try {
        const inst = new Html5Qrcode("partner-login-qr");
        scannerRef.current = inst;
        await inst.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          async (decoded) => {
            if (consumingRef.current) return;
            consumingRef.current = true;
            setScanBusy(true);
            try {
              await partnerApi.qrLogin(decoded);
              await stopScanner();
              setScanOpen(false);
              navigate("/partner");
            } catch (e) {
              setScanErr(
                e instanceof Error ? e.message : "QR sign-in failed",
              );
              consumingRef.current = false;
            } finally {
              setScanBusy(false);
            }
          },
          () => {},
        );
      } catch (e) {
        setScanErr(
          e instanceof Error
            ? `Camera error: ${e.message}`
            : "Could not start camera.",
        );
      }
    }, 100);
  }

  async function closeScanner() {
    await stopScanner();
    setScanOpen(false);
    setScanErr(null);
    consumingRef.current = false;
  }

  useEffect(() => {
    return () => {
      void stopScanner();
    };
  }, []);

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#f4f4f1] text-[#292b29]">
      {/* Warm, quiet operator-portal backdrop */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(231,91,50,0.09),transparent_54%),radial-gradient(ellipse_at_bottom,rgba(226,218,205,0.25),transparent_60%)]" />
        <div
          className="absolute inset-0 opacity-[0.035]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(90,78,65,.28) 1px, transparent 1px), linear-gradient(90deg, rgba(90,78,65,.28) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage:
              "radial-gradient(ellipse 75% 60% at 50% 35%, black, transparent 82%)",
          }}
        />
      </div>

      <div className="relative flex min-h-[100dvh] items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
        <div className="w-full max-w-[440px]">
          {/* Hero */}
          <div className="mb-6 text-center">
            <CrmLogo className="mx-auto h-20 w-20" />
            <div className="mt-3 text-[10px] font-bold uppercase tracking-[0.25em] text-[#c94d28]">
              Partner Portal
            </div>
            <p className="mx-auto mt-2 max-w-xs text-[13px] leading-relaxed text-[#737871]">
              Run your gym, classes, and bookings from one calm dashboard.
            </p>
          </div>

          {/* QR scan CTA — primary on mobile */}
          <button
            type="button"
            onClick={openScanner}
            className="group relative mb-4 flex w-full items-center gap-3.5 overflow-hidden rounded-md border border-[#edc5b6] bg-white p-4 text-left shadow-[0_8px_24px_-20px_rgba(72,52,38,.3)] transition-colors hover:border-[#df9879] hover:bg-[#fffaf7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933]"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-[#fff1eb] text-[#df5b32]">
              <QrCode className="h-6 w-6 text-[#df5b32]" />
            </div>
            <div className="relative flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-bold text-[#292b29]">
                  Scan QR to sign in
                </span>
                <Sparkles className="h-3.5 w-3.5 text-[#d77a4a]" />
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[#737871]">
                One-tap login — point camera at the code from your admin
              </div>
            </div>
            <div className="relative rounded-sm border border-[#f1d0c2] bg-[#fff5f0] px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-[#bd4926]">
              Fast
            </div>
          </button>

          <div className="mb-4 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#e2e1dc]" />
            <span className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#858982]">
              or sign in with email
            </span>
            <div className="h-px flex-1 bg-[#e2e1dc]" />
          </div>

          <form
            onSubmit={onSubmit}
            className="space-y-4 rounded-md border border-[#e5e5e1] bg-white p-5 shadow-[0_18px_48px_-30px_rgba(49,42,35,.28)] sm:p-6"
          >
            <div>
              <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#626760]">
                Email or staff username
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a0a39d]" />
                <input
                  type="text"
                  inputMode="email"
                  autoCapitalize="none"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-sm border border-[#dcded9] bg-[#fff] py-3 pl-10 pr-3 text-[14px] text-[#292b29] placeholder:text-[#a0a39d] focus:border-[#ff6933] focus:outline-none focus:ring-2 focus:ring-[#ff6933]/20"
                  placeholder="you@yourgym.in"
                  autoComplete="username"
                  required
                />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#626760]">
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a0a39d]" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-sm border border-[#dcded9] bg-[#fff] py-3 pl-10 pr-3 text-[14px] text-[#292b29] placeholder:text-[#a0a39d] focus:border-[#ff6933] focus:outline-none focus:ring-2 focus:ring-[#ff6933]/20"
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required
                />
              </div>
            </div>

            {err && (
              <div role="alert" className="rounded-sm border border-[#efc5b7] bg-[#fff3ef] p-3 text-sm text-[#a13e2a]">
                {err}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="relative flex w-full items-center justify-center gap-2 rounded-sm bg-[#ff6933] px-4 py-3.5 font-semibold text-white transition-colors hover:bg-[#c94d28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Sign in to portal
            </button>
          </form>

          {/* Trust strip */}
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <div className="flex items-center gap-2.5 rounded-md border border-[#e5e5e1] bg-white/75 p-3">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#63824d]" />
              <div className="text-[11px] leading-tight text-[#646963]">
                Secure
                <br />
                session login
              </div>
            </div>
            <div className="flex items-center gap-2.5 rounded-md border border-[#e5e5e1] bg-white/75 p-3">
              <Zap className="h-4 w-4 shrink-0 text-[#d77a4a]" />
              <div className="text-[11px] leading-tight text-[#646963]">
                Real-time
                <br />
                check-ins
              </div>
            </div>
          </div>

          <p className="mt-4 text-center text-[11px] leading-relaxed text-[#858982]">
            New gym partner? Contact your Iconic Fitness account manager for credentials.
            <br />
            Forgot password? Admin can reset it or issue a one-time QR.
          </p>
        </div>
      </div>

      {/* QR Scanner Modal */}
      {scanOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#292b29]/55 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="w-full max-w-md overflow-hidden rounded-t-xl border border-[#e5e5e1] bg-white shadow-2xl sm:rounded-lg">
            <div className="flex items-center justify-between border-b border-[#e5e5e1] px-5 py-4">
              <div className="flex items-center gap-2">
                <QrCode className="h-5 w-5 text-[#ff6933]" />
                <div className="font-semibold text-[#292b29]">
                  Scan login QR
                </div>
              </div>
              <button
                onClick={closeScanner}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#737871] transition-colors hover:bg-[#f4f4f1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5">
              <div className="relative aspect-square w-full overflow-hidden rounded-md bg-[#242624] ring-1 ring-[#e5e5e1]">
                <div id="partner-login-qr" className="absolute inset-0" />
                {/* Viewfinder corners */}
                <div className="pointer-events-none absolute inset-6 rounded-md">
                  <span className="absolute left-0 top-0 h-8 w-8 rounded-tl-md border-l-2 border-t-2 border-[#f0784f]" />
                  <span className="absolute right-0 top-0 h-8 w-8 rounded-tr-md border-r-2 border-t-2 border-[#f0784f]" />
                  <span className="absolute bottom-0 left-0 h-8 w-8 rounded-bl-md border-b-2 border-l-2 border-[#f0784f]" />
                  <span className="absolute bottom-0 right-0 h-8 w-8 rounded-br-md border-b-2 border-r-2 border-[#f0784f]" />
                </div>
                {scanBusy && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 text-white">
                    <Loader2 className="h-6 w-6 animate-spin" />
                    <div className="text-sm">Signing you in…</div>
                  </div>
                )}
              </div>

              <p className="mt-4 text-center text-xs leading-relaxed text-[#737871]">
                Ask your Iconic Fitness admin to open Partners → "QR sign-in" and hold
                the code in front of your camera.
              </p>

              {scanErr && (
                <div role="alert" className="mt-3 rounded-sm border border-[#efc5b7] bg-[#fff3ef] p-3 text-sm text-[#a13e2a]">
                  {scanErr}
                </div>
              )}

              <button
                onClick={closeScanner}
                className="mt-4 w-full rounded-sm border border-[#dcded9] bg-white py-3 text-sm font-semibold text-[#4f554e] transition-colors hover:bg-[#f6f6f3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
