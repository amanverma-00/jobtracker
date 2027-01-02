import { useEffect, useState } from "react";
import { api, ApiError, date, labels, statuses, type Job, type Status } from "./api";
import { Badge, Dialog, Monogram } from "./Dialogs";
import { Icon } from "./Icons";

export default function JobTable({ jobs, token, open, expired, saved, onSelecting }: {
  onSelecting: (active: boolean) => void;
  jobs: Job[];
  token: string;
  open: (id: number) => void;
  expired: () => void;
  saved: (message: string) => void;
}) {
  const [ids, setIds] = useState<number[]>([]);
  const [target, setTarget] = useState<Status | "">("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = jobs.filter(job => ids.includes(job.id));
  const all = selected.length === jobs.length;
  const changes = selected.filter(job => job.status !== target);
  const selecting = selected.length > 0;
  useEffect(() => {
    if (!selecting) return;
    onSelecting(true);
    return () => onSelecting(false);
  }, [selecting, onSelecting]);

  async function confirm() {
    if (!target || busy || !changes.length) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ changed: number }>("/applications/bulk-status", token, {
        method: "PATCH",
        body: JSON.stringify({ status: target, applications: selected.map(({ id, status }) => ({ id, status })) }),
      });
      setReview(false);
      saved(`Moved ${result.changed} ${result.changed === 1 ? "job" : "jobs"} to ${labels[target]}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) expired();
      else setError(err instanceof Error ? err.message : "Could not update jobs. Refresh and try again.");
    } finally { setBusy(false); }
  }

  return <div className="job-table">
    <div className={selected.length ? "selection-bar bulk-selection" : "selection-bar"}>
      <label>
        <input type="checkbox" checked={all} aria-label="Select this page"
          ref={input => { if (input) input.indeterminate = !!selected.length && !all; }}
          onChange={() => setIds(all ? [] : jobs.map(job => job.id))} />
        {selected.length ? `${selected.length} selected` : "Select this page"}
      </label>
      {!!selected.length && <>
        <button className="text-button" onClick={() => setIds([])}>Clear</button>
        <select aria-label="New status" value={target}
          onChange={event => setTarget(event.target.value as Status)}>
          <option value="" disabled>Change status</option>
          {statuses.map(status => <option key={status} value={status}>{labels[status]}</option>)}
        </select>
        <button className="button primary" disabled={!target || !changes.length}
          onClick={() => { setError(""); setReview(true); }}>Review</button>
        {target && !changes.length && <span>Already {labels[target]}</span>}
      </>}
    </div>
    <div className="table-head">
      <span>Role & company</span><span>Location</span><span>Status</span><span>Saved</span><span />
    </div>
    {jobs.map(job => (
      <div className="selectable-job" key={job.id}>
        <label>
          <input type="checkbox" aria-label={`Select ${job.snapshot.title} at ${job.snapshot.company}`}
            checked={ids.includes(job.id)} onChange={event => setIds(event.target.checked
              ? [...ids, job.id] : ids.filter(id => id !== job.id))} />
        </label>
          <button
            className="job-row"
            onClick={() => open(job.id)}
            aria-label={`View ${job.snapshot.title} at ${job.snapshot.company || "unknown company"}`}
          >
            <div className="job-identity">
              <Monogram company={job.snapshot.company} />
              <div>
                <strong>{job.snapshot.title}</strong>
                <span>
                  {job.snapshot.company || "Company not listed"}
                </span>
                {((job.tags || []).length > 0 || (job.priority || "none") !== "none") && (
                  <div className="job-labels">
                    {(job.priority || "none") !== "none" && <b data-priority={job.priority || "none"}>{job.priority || "none"} priority</b>}
                    {(job.tags || []).map(tag => <b key={tag}>{tag}</b>)}
                  </div>
                )}
              </div>
            </div>
            <span className="row-location">
              {job.snapshot.location || "Not listed"}
            </span>
            <Badge status={job.status} />
            <time className="row-date" dateTime={job.createdAt}>
              {date(job.createdAt)}
            </time>
            <Icon name="right" size={16} className="row-chevron" />
          </button>
      </div>
    ))}
    {review && target && <Dialog title="Review status changes" onClose={() => { if (!busy) setReview(false); }}>
      <div className="bulk-review">
        <h3>Move {changes.length} {changes.length === 1 ? "job" : "jobs"} to {labels[target]}?</h3>
        <ul>{changes.map(job => <li key={job.id}>
          <div><strong>{job.snapshot.title}</strong><br />{job.snapshot.company}</div>
          <Badge status={job.status} />
        </li>)}</ul>
        {selected.length > changes.length && <p>Already {labels[target]} and unchanged: {selected.length - changes.length}</p>}
        <p>Notes, tags and reminders stay unchanged. Scheduled emails will still be sent.</p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="button secondary" disabled={busy} onClick={() => setReview(false)}>Cancel</button>
          <button className="button primary" disabled={busy} onClick={confirm}>{busy ? "Updating…" : "Confirm changes"}</button>
        </footer>
      </div>
    </Dialog>}
  </div>;
}
