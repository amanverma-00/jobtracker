import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import { Icon } from "./Icons";
import "./reminders.css";

const states = {
  scheduled: "Scheduled", due: "Due", queued: "Queued",
  failed: "Last attempt failed", sent: "Sent",
};
type Role = { id: number; title: string; company: string };
type Reminder = Role & { reminderAt: string; version: number; state: keyof typeof states };
type Attempt = Role & { applicationId: number; attemptedAt: string; scheduledAt: string; sent: boolean };
type Report = { reminders: Reminder[]; history: Attempt[] };
const format = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const time = (value: string) => format.format(new Date(value));

export default function Reminders({ token, version, open, browse, expired }: {
  token: string; version: number; open: (id: number) => void;
  browse: () => void; expired: () => void;
}) {
  const [data, setData] = useState<Report>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = () => setRevision(n => n + 1);
  useEffect(() => { setNotice(""); }, [version]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    api<Report>("/reminders", token, { signal: controller.signal })
      .then(report => {
        if (controller.signal.aborted) return;
        setData(report);
        setError("");
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) expired();
        else setError(err.message);
      });
    return () => controller.abort();
  }, [token, version, revision]);

  async function snooze(item: Reminder, hours: number) {
    setBusy(true);
    setNotice("");
    try {
      const result = await api<{ reminderAt: string }>(`/applications/${item.id}/reminder/snooze`, token, {
        method: "POST", body: JSON.stringify({ version: item.version, hours }),
      });
      setNotice(`${item.title} snoozed until ${time(result.reminderAt)}.`);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) expired();
      else setError(err instanceof Error ? err.message : "Could not snooze this reminder.");
    } finally {
      setBusy(false);
    }
  }

  const pending = data?.reminders.filter(item => item.state !== "sent") ?? [];
  const sent = data?.reminders.filter(item => item.state === "sent") ?? [];
  function role(item: Role, id: number) {
    return <button className="follow-role" disabled={busy} onClick={() => open(id)}>
      <strong>{item.title || "Saved job"}</strong><span>{item.company}</span>
    </button>;
  }
  return <div className="follow-ups">
    <div className="page-heading">
      <div><h1>Reminders</h1><p>Times shown in {format.resolvedOptions().timeZone}.</p></div>
      <button className="text-button refresh" onClick={refresh}><Icon name="refresh" size={16} />Refresh</button>
    </div>
    {error && <p role="alert" className="error-banner">{error}</p>}
    {notice && <p role="status" className="follow-notice">{notice}</p>}
    {!data && !error && <p role="status">Loading reminders…</p>}
    {data && <>
      <section>
        <div className="section-title"><h2>Upcoming reminders <span>{pending.length}</span></h2></div>
        {!pending.length && <div className="follow-empty">
          <p>No upcoming reminders. Open an application to schedule a follow-up email.</p>
          <button className="text-button" onClick={browse}>View applications</button>
        </div>}
        {pending.map(item => <div className="follow-row" key={item.id}>
          {role(item, item.id)}
          <time dateTime={item.reminderAt}>{time(item.reminderAt)}</time>
          <span className="send-state" data-state={item.state}>{states[item.state]}</span>
          <select aria-label={`Snooze ${item.title} at ${item.company}`} value="" disabled={busy}
            onChange={event => void snooze(item, Number(event.target.value))}>
            <option value="" disabled>Snooze</option>
            <option value="1">+1 hour</option>
            <option value="24">+24 hours</option>
            <option value="168">+7 days</option>
          </select>
        </div>)}
        {!!pending.length && <p>Snooze adds time to the scheduled date, or starts from now if overdue. Open a job to edit or cancel.</p>}
      </section>
      <section>
        <h2>Email history</h2>
        <p>Up to 50 recent attempts. Sent means the email provider accepted the message. Inbox delivery is unconfirmed.</p>
        {data.history.map(item => <div className="follow-row history-row" key={item.id}>
          {role(item, item.applicationId)}
          <time dateTime={item.attemptedAt}>{time(item.attemptedAt)}</time>
          <span className="send-state" data-state={item.sent ? "sent" : "failed"}>{item.sent ? "Sent" : "Failed"}</span>
        </div>)}
        {sent.filter(item => !data.history.some(entry => entry.applicationId === item.id && entry.sent && entry.scheduledAt === item.reminderAt))
          .map(item => <div className="follow-row history-row" key={`legacy-${item.id}`}>
            {role(item, item.id)}<span>Scheduled for {time(item.reminderAt)}</span>
            <span className="send-state" data-state="sent">Sent</span>
          </div>)}
        {!data.history.length && !sent.length && <p className="follow-empty">No email attempts yet.</p>}
      </section>
    </>}
  </div>;
}
