import "./_group.css";
import { useState } from "react";

export function NeonReference() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState("");

  const showDemoNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  };

  return (
    <main
      className="staff-mockup neon-reference"
      aria-label="Iconic Fitness staff sign-in preview"
    >
      <div className="neon-reference__artboard">
        <img
          src="/__mockup/images/staff-login-reference.webp"
          alt="Iconic Fitness staff login screen with a trainer in a gym"
          className="neon-reference__art"
        />

        <button
          type="button"
          aria-label="Back"
          className="neon-reference__back"
          onClick={() => showDemoNotice("This is a visual preview.")}
        />

        <button
          type="button"
          aria-label="Login with OTP"
          className="neon-reference__otp"
          onClick={() =>
            showDemoNotice("OTP sign-in is shown for preview; no code is sent.")
          }
        />

        <button
          type="button"
          aria-label="Continue with Google"
          className="neon-reference__google"
          onClick={() =>
            showDemoNotice("Google sign-in is shown for preview only.")
          }
        />

        <label className="neon-reference__field neon-reference__username">
          <span className="sr-only">Username</span>
          <input
            type="text"
            autoComplete="username"
            placeholder="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>

        <label className="neon-reference__field neon-reference__password">
          <span className="sr-only">Password</span>
          <input
            type="password"
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        <button
          type="button"
          className="neon-reference__login"
          aria-label="Login"
          onClick={() =>
            showDemoNotice(
              username && password
                ? "Login is a visual preview; no account is checked."
                : "Enter a username and password to preview the fields.",
            )
          }
        />
      </div>

      {notice ? (
        <div className="neon-reference__notice" role="status" aria-live="polite">
          {notice}
        </div>
      ) : null}

      <style>{`
        .neon-reference {
          position: relative;
          isolation: isolate;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          height: 100dvh;
          min-height: 620px;
          overflow: hidden;
          background: #020a04;
          color: #f6fff5;
          font-family: ui-sans-serif, system-ui, sans-serif;
        }

        .neon-reference__artboard {
          position: relative;
          width: min(100vw, 55.8vh);
          aspect-ratio: 941 / 1672;
          flex: 0 0 auto;
          overflow: hidden;
        }

        .neon-reference__art {
          position: absolute;
          inset: 0;
          z-index: -1;
          width: 100%;
          height: 100%;
          object-fit: fill;
          user-select: none;
          pointer-events: none;
        }

        .neon-reference button,
        .neon-reference input {
          font: inherit;
        }

        .neon-reference button {
          position: absolute;
          border: 0;
          color: transparent;
          background: transparent;
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
        }

        .neon-reference button:focus-visible,
        .neon-reference__field:focus-within {
          outline: 2px solid #28ff20;
          outline-offset: 2px;
        }

        .neon-reference__back {
          top: 1.2%;
          left: 2.5%;
          width: 9%;
          height: 5%;
          border-radius: 50%;
        }

        .neon-reference__otp {
          top: 47.4%;
          left: 9.8%;
          width: 80.4%;
          height: 6.4%;
          border-radius: 999px;
        }

        .neon-reference__google {
          top: 58.4%;
          left: 9.8%;
          width: 80.4%;
          height: 6.3%;
          border-radius: 999px;
        }

        .neon-reference__field {
          position: absolute;
          left: 10%;
          width: 80%;
          height: 6%;
          display: flex;
          align-items: center;
          border-radius: 999px;
          overflow: hidden;
        }

        .neon-reference__username {
          top: 68.2%;
        }

        .neon-reference__password {
          top: 75.7%;
        }

        .neon-reference__field input {
          width: 100%;
          height: 100%;
          min-width: 0;
          padding: 0 12% 0 18%;
          border: 1px solid transparent;
          border-radius: inherit;
          outline: 0;
          color: #f5fff4;
          background: transparent;
          font-size: clamp(13px, 3.7vw, 18px);
        }

        .neon-reference__field input::placeholder {
          color: transparent;
          opacity: 1;
        }

        .neon-reference__field:focus-within input,
        .neon-reference__field input:not(:placeholder-shown) {
          border-color: rgba(42, 255, 34, 0.8);
          background: rgba(4, 13, 7, 0.92);
        }

        .neon-reference__field:focus-within input::placeholder {
          color: #aeb0ae;
        }

        .neon-reference__login {
          top: 84.2%;
          left: 10%;
          width: 80%;
          height: 5.8%;
          border-radius: 999px;
        }

        .neon-reference__notice {
          position: absolute;
          z-index: 2;
          right: 8%;
          bottom: 2%;
          left: 8%;
          padding: 12px 16px;
          border: 1px solid rgba(47, 255, 35, 0.65);
          border-radius: 14px;
          color: #f4fff3;
          background: rgba(3, 15, 6, 0.96);
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.4);
          font-size: 13px;
          line-height: 1.4;
          text-align: center;
        }

        .neon-reference .sr-only {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }

        @media (max-height: 700px) {
          .neon-reference {
            min-height: 560px;
          }

          .neon-reference__artboard {
            width: min(100vw, 55.8vh);
          }
        }
      `}</style>
    </main>
  );
}
