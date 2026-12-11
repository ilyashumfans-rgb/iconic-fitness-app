import "./_group.css";
import { useState } from "react";

export function Current() {
  const [notice, setNotice] = useState("");

  return (
    <main className="staff-mockup current-source">
      <img
        src="/__mockup/images/staff-login-current-hero.webp"
        alt=""
        className="current-source__hero"
      />
      <div className="current-source__scrim" />

      <button
        type="button"
        aria-label="Back to membership sign-in"
        className="current-source__back"
        onClick={() => setNotice("Back navigation is handled by the app.")}
      >
        ‹
      </button>
      <img
        src="/__mockup/images/staff-login-current-logo.png"
        alt="Iconic Fitness"
        className="current-source__logo"
      />

      <div className="current-source__card-wrap">
        <section className="current-source__card">
          <div className="current-source__inner">
            <div className="current-source__header">
              <span className="current-source__badge" aria-hidden="true">
                ◈
              </span>
              <div className="current-source__header-text">
                <p className="current-source__eyebrow">STUDIO ACCESS</p>
                <h1>Staff sign in</h1>
              </div>
            </div>

            <p className="current-source__description">
              For trainers, MCs and the studio team. Sign in with the WhatsApp
              number saved by your admin, or use your existing credentials.
            </p>

            <div className="current-source__otp">
              <p className="current-source__section-title">
                SIGN IN WITH WHATSAPP
              </p>
              <label className="current-source__field">
                <span className="current-source__label">
                  Registered WhatsApp mobile
                </span>
                <input
                  type="tel"
                  autoComplete="tel"
                  placeholder="9876543210"
                  aria-label="Registered WhatsApp mobile"
                />
              </label>
              <button
                type="button"
                className="current-source__button"
                onClick={() =>
                  setNotice("OTP delivery is handled by the app.")
                }
              >
                Send WhatsApp code
              </button>
            </div>

            <div className="current-source__divider-row">
              <span className="current-source__divider-line" />
              <span className="current-source__divider">or use Google</span>
              <span className="current-source__divider-line" />
            </div>
            <button
              type="button"
              className="current-source__button current-source__button--secondary"
              onClick={() => setNotice("Google sign-in is handled by the app.")}
            >
              Continue with Google
            </button>

            <div className="current-source__divider-row">
              <span className="current-source__divider-line" />
              <span className="current-source__divider">or use credentials</span>
              <span className="current-source__divider-line" />
            </div>

            <label className="current-source__field">
              <span className="current-source__label">Email or username</span>
              <input
                type="text"
                autoComplete="username"
                placeholder="you@studio.com or username"
                aria-label="Email or username"
              />
            </label>
            <label className="current-source__field">
              <span className="current-source__label">Password</span>
              <input
                type="password"
                autoComplete="current-password"
                placeholder="Your password"
                aria-label="Password"
              />
            </label>
            <button
              type="button"
              className="current-source__button"
              onClick={() => setNotice("Password sign-in is handled by the app.")}
            >
              Log in to studio
            </button>
          </div>
        </section>

        <button
          type="button"
          className="current-source__switch"
          onClick={() => setNotice("Membership sign-in is a separate screen.")}
        >
          Not staff? Membership login <span aria-hidden="true">→</span>
        </button>
      </div>

      {notice ? (
        <div className="current-source__notice" role="status" aria-live="polite">
          {notice}
        </div>
      ) : null}
    </main>
  );
}
