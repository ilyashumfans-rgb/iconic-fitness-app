import { useAuth, useSSO } from "@clerk/expo";
import { useSignInWithApple } from "@clerk/expo/apple";
import * as AuthSession from "expo-auth-session";
import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Platform } from "react-native";

import { StaffLoginArtwork } from "@/components/StaffLoginArtwork";
import { ThemeContext } from "@/hooks/useTheme";
import {
  saveStaffProfile,
  staffFetch,
  type StaffProfile,
} from "@/lib/staffSession";
import { ssoRedirectOptions } from "@/lib/ssoRedirect";

// Permanently dark, cinematic brand screen — force the dark palette so it
// never washes out in system light mode.
const FORCE_DARK = {
  mode: "dark" as const,
  scheme: "dark" as const,
  setMode: () => {},
  toggle: () => {},
};

/**
 * Studio (staff) login — lives at the ROOT of the router (not inside the
 * `(auth)` group) on purpose: social SSO briefly creates a Clerk
 * session to prove the trainer owns the Gmail account, and the `(auth)`
 * layout would instantly redirect any Clerk-signed-in user to the member
 * tabs. Here we exchange the Clerk session for a staff cookie session and
 * immediately sign back out of Clerk.
 */
export default function StaffLoginScreen() {
  return (
    <ThemeContext.Provider value={FORCE_DARK}>
      <StaffLoginContent />
    </ThemeContext.Provider>
  );
}

function StaffLoginContent() {
  const router = useRouter();
  const { startSSOFlow } = useSSO();
  const { startAppleAuthenticationFlow } = useSignInWithApple();
  const { getToken, signOut } = useAuth();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [whatsappMobile, setWhatsappMobile] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ssoBusy, setSsoBusy] = useState<"google" | "apple" | null>(null);

  const finishLogin = useCallback(
    async (profile: StaffProfile) => {
      await saveStaffProfile(profile);
      router.replace("/staff-home");
    },
    [router],
  );

  const onLogin = useCallback(async () => {
    setError(null);
    const id = identifier.trim();
    if (!id || !password) {
      setError("Enter your email or username, and your password.");
      return;
    }
    setBusy(true);
    try {
      const res = await staffFetch("/staff/login", {
        method: "POST",
        body: JSON.stringify({ identifier: id, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(data?.error ?? "Invalid credentials");
        return;
      }
      await finishLogin((await res.json()) as StaffProfile);
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }, [identifier, password, finishLogin]);

  const onWhatsappOtp = useCallback(async () => {
    setOtpError(null);
    if (otpChallengeId && !/^\d{6}$/.test(otpCode.trim())) {
      setOtpError("Enter the six-digit WhatsApp code.");
      return;
    }
    setOtpBusy(true);
    try {
      const path = otpChallengeId
        ? "/staff/whatsapp/verify"
        : "/staff/whatsapp/request";
      const body = otpChallengeId
        ? { challengeId: otpChallengeId, code: otpCode.trim() }
        : { mobile: whatsappMobile.trim() };
      const res = await staffFetch(path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setOtpError(data?.error ?? "WhatsApp sign-in failed. Please try again.");
        return;
      }
      if (otpChallengeId) {
        await finishLogin((await res.json()) as StaffProfile);
      } else {
        const data = (await res.json()) as {
          challengeId: string;
          message: string;
        };
        setOtpChallengeId(data.challengeId);
        setOtpCode("");
        setOtpNotice(data.message);
      }
    } catch {
      setOtpError("Couldn't reach the server. Check your connection.");
    } finally {
      setOtpBusy(false);
    }
  }, [otpChallengeId, otpCode, whatsappMobile, finishLogin]);

  const onResendWhatsappOtp = useCallback(async () => {
    setOtpError(null);
    setOtpBusy(true);
    try {
      const res = await staffFetch("/staff/whatsapp/request", {
        method: "POST",
        body: JSON.stringify({ mobile: whatsappMobile.trim() }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setOtpError(data?.error ?? "Couldn't resend the code. Please try again.");
        return;
      }
      const data = (await res.json()) as {
        challengeId: string;
        message: string;
      };
      setOtpChallengeId(data.challengeId);
      setOtpCode("");
      setOtpNotice(data.message);
    } catch {
      setOtpError("Couldn't reach the server. Check your connection.");
    } finally {
      setOtpBusy(false);
    }
  }, [whatsappMobile]);

  const onSso = useCallback(async (provider: "google" | "apple") => {
    if (ssoBusy) return;
    const providerName = provider === "apple" ? "Apple" : "Google";
    setError(null);
    setSsoBusy(provider);
    let clerkSessionCreated = false;
    try {
      let sessionId: string | null = null;
      let activateSession:
        | ((params: { session: string }) => Promise<void>)
        | undefined;

      if (provider === "apple") {
        const appleResult = await startAppleAuthenticationFlow();
        sessionId = appleResult.createdSessionId;
        activateSession = appleResult.setActive;
        if (
          !sessionId &&
          appleResult.signUp &&
          appleResult.signUp.status === "missing_requirements" &&
          (appleResult.signUp.missingFields?.length ?? 0) === 0
        ) {
          const result = await appleResult.signUp.update({});
          if (result.status === "complete") {
            sessionId = result.createdSessionId;
          }
        }
        // The native hook returns no session when the user cancels.
        if (!sessionId || !activateSession) {
          if (appleResult.signUp?.status === "missing_requirements") {
            setError(
              "Apple sign-in needs additional account details before this staff identity can be verified.",
            );
          }
          return;
        }
      } else {
        const { createdSessionId, setActive, signUp, authSessionResult } =
          await startSSOFlow({
            strategy: "oauth_google",
            ...ssoRedirectOptions(Platform.OS, () =>
              AuthSession.makeRedirectUri(),
            ),
          });
        sessionId = createdSessionId;
        activateSession = setActive;
        if (
          !sessionId &&
          signUp &&
          signUp.status === "missing_requirements" &&
          (signUp.missingFields?.length ?? 0) === 0
        ) {
          const result = await signUp.update({});
          if (result.status === "complete") {
            sessionId = result.createdSessionId;
          }
        }
        if (!sessionId || !activateSession) {
          if (
            authSessionResult?.type !== "cancel" &&
            authSessionResult?.type !== "dismiss"
          ) {
            setError("Google sign-in didn't complete. Please try again.");
          }
          return;
        }
      }
      // Activate the Clerk session only long enough to mint a token proving
      // ownership of the verified email — we sign out again either way below.
      await activateSession({ session: sessionId });
      clerkSessionCreated = true;
      const token = await getToken();
      if (!token) {
        setError(`${providerName} sign-in didn't complete. Please try again.`);
        return;
      }
      const res = await staffFetch("/staff/sso-login", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(
          data?.error ??
            `This ${providerName} account isn't registered as staff. Ask the admin to add its verified email.`,
        );
        return;
      }
      const profile = (await res.json()) as StaffProfile;
      // Drop the temporary Clerk (member) session BEFORE entering the studio
      // area so the trainer isn't also signed in as a member. If sign-out
      // fails here, the flag stays true and the finally block retries.
      await signOut();
      clerkSessionCreated = false;
      await finishLogin(profile);
    } catch (err: unknown) {
      if (!isAppleCancellation(err)) {
        setError(`${providerName} sign-in failed. Please try again.`);
      }
    } finally {
      if (clerkSessionCreated) {
        await signOut().catch(() => {});
      }
      setSsoBusy(null);
    }
  }, [
    ssoBusy,
    startSSOFlow,
    startAppleAuthenticationFlow,
    getToken,
    signOut,
    finishLogin,
  ]);

  return (
    <StaffLoginArtwork
      identifier={identifier}
      password={password}
      whatsappMobile={whatsappMobile}
      otpCode={otpCode}
      otpChallengeId={otpChallengeId}
      otpBusy={otpBusy}
      otpError={otpError}
      otpNotice={otpNotice}
      busy={busy}
      ssoBusy={ssoBusy}
      error={error}
      onIdentifierChange={setIdentifier}
      onPasswordChange={setPassword}
      onWhatsappMobileChange={setWhatsappMobile}
      onOtpCodeChange={(value) =>
        setOtpCode(value.replace(/\D/g, "").slice(0, 6))
      }
      onClearOtpChallenge={() => {
        setOtpChallengeId(null);
        setOtpCode("");
        setOtpNotice(null);
        setOtpError(null);
      }}
      onLogin={() => void onLogin()}
      onRequestOrVerifyOtp={() => void onWhatsappOtp()}
      onResendOtp={() => void onResendWhatsappOtp()}
      onGoogle={() => void onSso("google")}
      onApple={() => void onSso("apple")}
      onBack={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/(auth)/welcome");
      }}
      onMembershipLogin={() => router.replace("/(auth)/welcome")}
      onOtpErrorClear={() => setOtpError(null)}
    />
  );
}

function isAppleCancellation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    err.code === "ERR_REQUEST_CANCELED"
  );
}
