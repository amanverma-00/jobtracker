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
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      onSuccess(
        await api<Session>(`/auth/${mode}`, undefined, {
          method: "POST",
          body: JSON.stringify({ email, password }),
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
            Save roles from LinkedIn and track each application from first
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
            {mode === "login" ? "Welcome back" : "Create your account"}
          </h2>
          <p>
            {mode === "login"
              ? "Sign in to view your applications."
              : "Use this account in the extension too."}
          </p>
          {message && (
            <p className="notice" role="status">
              {message}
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
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={busy}
            />
            <label htmlFor="password">Password</label>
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
              {mode === "register"
                ? "Use 12 or more characters to protect your account."
                : "Use the same account as your Trackit extension."}
            </small>
            {error && (
              <p className="error-message" role="alert">
                {error}
              </p>
            )}
            <button className="button primary auth-submit" disabled={busy}>
              {busy
                ? "Connecting…"
                : mode === "login"
                  ? "Sign in"
                  : "Create account"}
              {!busy && <Icon name="arrow" size={18} />}
            </button>
          </form>
          <div className="auth-switch">
            {mode === "login" ? "New to Trackit?" : "Already have an account?"}{" "}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setError("");
              }}
            >
              {mode === "login" ? "Create an account" : "Sign in"}
            </button>
          </div>
        </div>
        <p className="auth-bottom">
          <Icon name="puzzle" size={16} /> Trackit for LinkedIn
        </p>
      </section>
    </main>
  );
}
