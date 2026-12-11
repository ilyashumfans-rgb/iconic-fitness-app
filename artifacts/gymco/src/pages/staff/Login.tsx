import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { staffApi } from "@/lib/staffApi";
import { Loader2 } from "lucide-react";
import { CrmLogo } from "@/components/CrmLogo";

export default function StaffLogin() {
  const [, navigate] = useLocation();
  const [mode, setMode] = useState<"whatsapp" | "password">("whatsapp");
  const [mobile, setMobile] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    staffApi
      .me()
      .then(() => navigate("/staff"))
      .catch(() => {
        // not signed in — show form
      });
  }, [navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (mode === "whatsapp") {
      if (challengeId && !/^\d{6}$/.test(otpCode.trim())) {
        setErr("Enter the six-digit WhatsApp code.");
        return;
      }
      setOtpBusy(true);
      try {
        if (!challengeId) {
          const response = await staffApi.whatsappOtp.request(mobile);
          setChallengeId(response.challengeId);
          setOtpCode("");
          setOtpNotice(response.message);
        } else {
          await staffApi.whatsappOtp.verify(challengeId, otpCode.trim());
          navigate("/staff");
        }
      } catch (e) {
        setErr(e instanceof Error ? e.message : "WhatsApp sign-in failed");
      } finally {
        setOtpBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      await staffApi.login(email, password);
      navigate("/staff");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const resendWhatsappCode = async () => {
    setOtpBusy(true);
    setErr(null);
    try {
      const response = await staffApi.whatsappOtp.request(mobile);
      setChallengeId(response.challengeId);
      setOtpCode("");
      setOtpNotice(response.message);
    } catch (e) {
      // Keep the current challenge usable if the resend cooldown has not passed.
      setErr(e instanceof Error ? e.message : "Couldn't resend the code");
    } finally {
      setOtpBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-[#f4f4f1] px-4 py-8 text-[#292b29] sm:px-6">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(231,91,50,0.09),transparent_54%),radial-gradient(ellipse_at_bottom,rgba(226,218,205,0.25),transparent_60%)]" />
      <div className="relative w-full max-w-[440px]">
        <div className="mb-6 text-center">
          <CrmLogo className="mx-auto h-20 w-20" />
          <div className="mt-4 text-[26px] font-extrabold tracking-tight text-[#292b29]">
            Iconic Fitness
          </div>
          <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.25em] text-[#c94d28]">
            Staff Portal
          </div>
          <div className="mt-2 text-[12px] text-[#737871]">
            Access the features your admin has assigned to you
          </div>
        </div>

        <form
          onSubmit={submit}
          className="space-y-5 rounded-md border border-[#e5e5e1] bg-white p-5 shadow-[0_18px_48px_-30px_rgba(49,42,35,.28)] sm:p-6"
        >
          <div className="grid grid-cols-2 gap-2 rounded-sm bg-[#f4f4f1] p-1">
            <button
              type="button"
              aria-pressed={mode === "whatsapp"}
              onClick={() => { setMode("whatsapp"); setErr(null); }}
              className={`rounded-sm px-3 py-2 text-sm font-semibold ${mode === "whatsapp" ? "bg-white text-[#292b29] shadow-sm" : "text-[#737871]"}`}
            >
              WhatsApp OTP
            </button>
            <button
              type="button"
              aria-pressed={mode === "password"}
              onClick={() => { setMode("password"); setErr(null); }}
              className={`rounded-sm px-3 py-2 text-sm font-semibold ${mode === "password" ? "bg-white text-[#292b29] shadow-sm" : "text-[#737871]"}`}
            >
              Password
            </button>
          </div>

          {mode === "whatsapp" ? (
            <>
              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#626760]">
                  Registered WhatsApp mobile
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="w-full rounded-sm border border-[#dcded9] bg-white px-4 py-3 text-[14px] text-[#292b29] placeholder:text-[#a0a39d] focus:border-[#ff6933] focus:outline-none focus:ring-2 focus:ring-[#ff6933]/20"
                  placeholder="9876543210"
                  autoComplete="tel"
                  required
                  disabled={Boolean(challengeId)}
                  autoFocus
                />
              </div>
              {challengeId && (
                <div>
                  <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#626760]">
                    Six-digit code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="w-full rounded-sm border border-[#dcded9] bg-white px-4 py-3 text-[14px] tracking-[0.3em] text-[#292b29] placeholder:text-[#a0a39d] focus:border-[#ff6933] focus:outline-none focus:ring-2 focus:ring-[#ff6933]/20"
                    placeholder="••••••"
                    autoComplete="one-time-code"
                    required
                    autoFocus
                  />
                </div>
              )}
              {otpNotice && <p className="text-xs text-[#626760]">{otpNotice}</p>}
            </>
          ) : (
            <>
              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#626760]">
                  Email or username
                </label>
                <input
                  type="text"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-sm border border-[#dcded9] bg-white px-4 py-3 text-[14px] text-[#292b29] placeholder:text-[#a0a39d] focus:border-[#ff6933] focus:outline-none focus:ring-2 focus:ring-[#ff6933]/20"
                  placeholder="staff@iconicfitnessindia.com or username"
                  autoComplete="username"
                  required
                  autoFocus
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#626760]">
                  Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-sm border border-[#dcded9] bg-white px-4 py-3 text-[14px] text-[#292b29] placeholder:text-[#a0a39d] focus:border-[#ff6933] focus:outline-none focus:ring-2 focus:ring-[#ff6933]/20"
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required
                />
              </div>
            </>
          )}

          {err && (
            <div role="alert" className="rounded-sm border border-[#efc5b7] bg-[#fff3ef] p-3 text-sm text-[#a13e2a]">
              {err}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || otpBusy}
            className="flex w-full items-center justify-center gap-2 rounded-sm bg-[#ff6933] px-4 py-3 font-semibold text-white transition-colors hover:bg-[#c94d28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {(busy || otpBusy) && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy || otpBusy
              ? mode === "whatsapp" && challengeId ? "Verifying…" : mode === "whatsapp" ? "Sending code…" : "Signing in…"
              : mode === "whatsapp"
                ? challengeId ? "Verify code and sign in" : "Send WhatsApp code"
                : "Sign in to staff portal"}
          </button>
          {mode === "whatsapp" && challengeId && (
            <div className="flex justify-center gap-5">
              <button
                type="button"
                disabled={otpBusy}
                onClick={() => void resendWhatsappCode()}
                className="text-sm font-medium text-[#c94d28] hover:underline disabled:opacity-60"
              >
                Resend code
              </button>
              <button
                type="button"
                disabled={otpBusy}
                onClick={() => {
                  setChallengeId(null);
                  setOtpCode("");
                  setOtpNotice(null);
                  setErr(null);
                }}
                className="text-sm font-medium text-[#626760] hover:underline disabled:opacity-60"
              >
                Change number
              </button>
            </div>
          )}

          <div className="border-t border-[#e9e9e5] pt-3 text-center text-[11px] leading-relaxed text-[#858982]">
            Use the WhatsApp number saved by your admin. If it is not set, ask your Iconic Fitness admin to update your staff account.
            <br />
            Forgot your password? Your admin can reset it for you.
          </div>
        </form>
      </div>
    </div>
  );
}
