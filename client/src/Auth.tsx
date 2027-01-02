import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "./api";
import type { Session } from "./api";
import { Icon, Mark } from "./Icons";

export default function Auth({
  onSuccess,
  message,
}: {
  onSuccess: (session: Session) => void;
  message: string;
}) {
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">("login");
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [notice, setNotice] = useState("");
  const recovering = mode === "forgot" || mode === "reset";
  function change(next: typeof mode) {
    setMode(next);
    setVerifying(false);
    setCode("");
    setPassword("");
    setNotice("");
    setError("");
  }
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function sendSignupCode() {
    setBusy(true);
    setError("");
    try {
      await api("/auth/signup-code", undefined, { method: "POST", body: JSON.stringify({ email }) });
      setVerifying(true);
      setCode("");
      setNotice("Check your inbox for a six-digit code. It expires in 15 minutes.");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === "register" && !verifying) return sendSignupCode();
    setError("");
    setBusy(true);
    try {
      if (recovering) {
        await api("/auth/" + mode, undefined, { method: "POST",
          body: JSON.stringify(mode === "forgot" ? { email } : { email, code, password }) });
        if (mode === "forgot") {
          change("reset");
          setNotice("If an account exists, a code will arrive by email. It expires in 15 minutes.");
        } else {
          change("login");
          setNotice("Password updated. Sign in again on each device.");
        }
        return;
      }
      onSuccess(
        await api<Session>(`/auth/${mode}`, undefined, {
          method: "POST",
          body: JSON.stringify({ email, password, code: verifying ? code : undefined }),
        }),
      );
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-layout">
      <section className="auth-story">
        <a href="/" className="wordmark" aria-label="Trackit home">
          <Mark />
          trackit<span className="wordmark-dot">.</span>
        </a>
        <div className="story-content">
          <h1>
            Your job search,
            <br />
            all in one place.
          </h1>
          <p>
            Save jobs with the extension. Track each application from first
            contact to offer.
          </p>
        </div>
        <svg
          className="auth-art"
          viewBox="0 0 640 420"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {Array.from({ length: 42 }, (_, i) => (
            <path
              key={i}
              d={`M-10 ${180 + i * 7} C 200 ${-70 + i * 12}, 355 ${570 - i * 3}, 660 ${15 + i * 7}`}
              fill="none"
              stroke="#3864bf"
              strokeWidth="1.3"
            />
          ))}
        </svg>
      </section>
      <section className="auth-panel" aria-labelledby="auth-heading">
        <div className="auth-form-wrap">
          <h2 id="auth-heading">
            {verifying ? "Verify your email" : recovering ? "Reset password" : mode === "login" ? "Welcome back" : "Create your account"}
          </h2>
          <p>
            {recovering ? "Use the email you registered with Trackit." : mode === "login"
              ? "Sign in to view your applications."
              : "Use this account in the extension too."}
          </p>
          {(notice || (message && !recovering)) && (
            <p className="notice" role="status">
              {notice || message}
            </p>
          )}
          <form onSubmit={submit}>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              maxLength={254}
              value={email}
              readOnly={verifying}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={busy}
            />
            {mode === "reset" && <>
              <label htmlFor="reset-code">Reset code</label>
              <input id="reset-code" autoComplete="one-time-code" value={code}
                onChange={event => setCode(event.target.value)} required disabled={busy} />
            </>}
            {verifying && <>
              <label htmlFor="signup-code">Signup code</label>
              <input id="signup-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
                maxLength={6} required autoFocus disabled={busy} value={code} onChange={e => setCode(e.target.value)} />
            </>}
            {mode !== "forgot" && !verifying && <>
            <label htmlFor="password">{mode === "reset" ? "New password" : "Password"}</label>
            <input
              id="password"
              type="password"
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              placeholder="At least 12 characters"
              minLength={12}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby="password-help"
              required
              disabled={busy}
            />
            <small id="password-help">
              {mode !== "login"
                ? "Use 12 or more characters to protect your account."
                : "Use the same account as your Trackit extension."}
            </small>
            </>}
            {error && (
              <p className="error-message" role="alert">
                {error}
              </p>
            )}
            <button className="button primary auth-submit" disabled={busy}>
              {busy
                ? "Connecting…"
                : mode === "forgot" ? "Send reset code" : mode === "reset" ? "Update password" : mode === "login"
                  ? "Sign in"
                  : verifying ? "Verify and create account" : "Send signup code"}
              {!busy && <Icon name="arrow" size={18} />}
            </button>
          </form>
          {verifying && <div className="auth-switch">
            <button className="text-button" disabled={busy} onClick={sendSignupCode}>Resend code</button>
            {" · "}<button className="text-button" disabled={busy} onClick={() => change("register")}>Change email</button>
          </div>}
          {mode === "login" && <button className="text-button recovery-link" disabled={busy}
            onClick={() => change("forgot")}>Forgot password?</button>}
          {mode === "reset" && <button className="text-button recovery-link" disabled={busy}
            onClick={() => change("forgot")}>Request another code</button>}
          <div className="auth-switch">
            {recovering ? "" : mode === "login" ? "New to Trackit?" : "Already have an account?"}{" "}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                change(mode === "login" ? "register" : "login");
              }}
            >
              {mode === "login" ? "Create an account" : "Sign in"}
            </button>
          </div>
        </div>
        <p className="auth-bottom">
          <Icon name="puzzle" size={16} /> Trackit for Chrome
        </p>
      </section>
    </main>
  );
}
