import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import { Dialog } from "./Dialogs";

type Profile = {
  email: string; verifiedAt: string | null; sessions: number;
  events: { event: string; createdAt: string }[];
};

export default function Account({ token, close, logout }: {
  token: string; close: () => void; logout: (message: string) => void;
}) {
  const [profile, setProfile] = useState<Profile>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [review, setReview] = useState<"delete" | "logout-all" | null>(null);
  const [revision, setRevision] = useState(0);
  function fail(err: unknown) {
    if (err instanceof ApiError && err.status === 401) logout("Your session expired. Sign in again.");
    else setError(err instanceof Error ? err.message : "Could not update account.");
  }
  useEffect(() => {
    const controller = new AbortController();
    api<Profile>("/account", token, { signal: controller.signal }).then(setProfile)
      .catch(err => { if (!controller.signal.aborted) fail(err); });
    return () => controller.abort();
  }, [token, revision]);

  async function action(name: "verify" | "send-code" | "export" | "logout-all" | "delete") {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (name === "export") {
        const data = await api("/account/export", token);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        link.download = "trackit-account.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        setRevision(n => n + 1);
        return;
      }
      const body = name === "delete" ? { password, confirmation } : name === "verify" ? { code } : {};
      await api("/account/" + name, token, { method: "POST", body: JSON.stringify(body) });
      if (name === "delete") logout("Your Trackit account has been deleted.");
      if (name === "logout-all") logout("Signed out on all devices.");
      if (name === "send-code") setMessage("Check your inbox. The code expires in 15 minutes.");
      if (name === "verify") { setCode(""); setRevision(n => n + 1); }
    } catch (err) { fail(err); }
    finally { setBusy(false); setPassword(""); }
  }

  return <Dialog title="Account settings" onClose={() => { if (!busy) close(); }}>
    <div className="account-settings">
      {!profile && !error && <p role="status">Loading account…</p>}
      {profile && !review && <>
        <section>
          <h3>{profile.email}</h3>
          {profile.verifiedAt ? <p className="verified">Email verified</p> : <>
            <button className="text-button" disabled={busy} onClick={() => action("send-code")}>Send verification code</button>
            {message && <p role="status">{message}</p>}
            <form onSubmit={event => { event.preventDefault(); void action("verify"); }}>
              <input aria-label="Verification code" autoComplete="one-time-code" required placeholder="Verification code"
                disabled={busy} value={code} onChange={event => setCode(event.target.value)} />
              <button className="button secondary" disabled={busy || !code.trim()}>Verify</button>
            </form>
          </>}
        </section>
        <section>
          <h3>Sessions</h3>
          <p>{profile.sessions} active {profile.sessions === 1 ? "session" : "sessions"}, including this browser.</p>
          <button className="text-button" disabled={busy} onClick={() => { setError(""); setReview("logout-all"); }}>Sign out everywhere</button>
          {!!profile.events.length && <details>
            <summary>Recent security activity</summary>
            {profile.events.map((event, i) => <p key={i}>{event.event} · {new Date(event.createdAt).toLocaleString()}</p>)}
          </details>}
        </section>
        <section>
          <h3>Account data</h3>
          <p>Download a private JSON copy of your applications, notes, reminders and account history.</p>
          <button className="text-button" disabled={busy} onClick={() => action("export")}>Download account data</button>
        </section>
        <button className="text-button danger" disabled={busy} onClick={() => { setError(""); setReview("delete"); }}>Delete account</button>
      </>}
      {review && <>
        {review === "delete" ? <>
          <h3>Permanently delete your account?</h3>
          <p>This removes your applications, notes, history and reminders. Shared job listings remain. This cannot be undone.</p>
          <label>Current password<input type="password" autoComplete="current-password" value={password}
            onChange={event => setPassword(event.target.value)} disabled={busy} /></label>
          <label>Type DELETE to confirm<input value={confirmation}
            onChange={event => setConfirmation(event.target.value)} disabled={busy} /></label>
        </> : <>
          <h3>Sign out on every device?</h3>
          <p>You’ll need to sign in again here and in the Trackit extension.</p>
        </>}
        <footer>
          <button className="button secondary" disabled={busy} onClick={() => {
            setPassword(""); setConfirmation(""); setError(""); setReview(null);
          }}>Cancel</button>
          <button className={review === "delete" ? "button delete-account" : "button primary"}
            disabled={busy || (review === "delete" && (!password || confirmation !== "DELETE"))}
            onClick={() => action(review)}>{review === "delete" ? "Delete permanently" : "Confirm sign out"}</button>
        </footer>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </Dialog>;
}
