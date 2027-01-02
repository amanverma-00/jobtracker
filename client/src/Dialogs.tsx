import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api, ApiError, date, labels, statuses, jobSites } from "./api";
import type { Job, Session, Status } from "./api";
import { Icon } from "./Icons";

export function Dialog({
  title,
  children,
  onClose,
  drawer = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = "";
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={drawer ? "dialog drawer" : "dialog"}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            close.current();
        }
      }}
    >
      <div className="dialog-top">
        <span>{title}</span>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={() => close.current()}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function ExtensionHelp({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Capture with Trackit" onClose={onClose}>
      <div className="help-content">
        <div className="help-icon">
          <Icon name="puzzle" size={28} />
        </div>
        <h2>Found a job worth keeping?</h2>
        <p>
          Save its details with the extension, then come back here to keep track of
          what happens next.
        </p>
        <ol className="setup-steps">
          <li>
            <strong>Install the extension</strong>
            <span>
              Download and unzip it. Open Chrome's Extensions page, enable
              Developer mode, then choose Load unpacked. Select the folder that
              contains manifest.json.
            </span>
            <a
              className="button secondary"
              href="/trackit-linkedin.zip"
              download
            >
              <Icon name="puzzle" size={16} />
              Download extension
            </a>
          </li>
          <li>
            <strong>Capture a job</strong>
            <span>
              Sign in with this same Trackit account. Open a job on LinkedIn, Indeed, Naukri, Wellfound or Greenhouse,
              expand its description, then click Capture current job in the
              extension.
            </span>
          </li>
          <li>
            <strong>Review and save</strong>
            <span>
              Choose a status, add notes if needed, and save. Refresh this
              dashboard to review the captured details.
            </span>
          </li>
        </ol>
        <div className="job-site-links">
        <a
          className="button primary"
          href="https://www.linkedin.com/jobs/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open LinkedIn jobs
          <Icon name="external" size={16} />
        </a>
        <a className="button secondary" href="https://in.indeed.com/" target="_blank" rel="noopener noreferrer">
          Open Indeed jobs <Icon name="external" size={16} />
        </a>
        <a className="button secondary" href="https://www.naukri.com/" target="_blank" rel="noopener noreferrer">
          Open Naukri <Icon name="external" size={16} />
        </a>
        <a className="button secondary" href="https://wellfound.com/jobs" target="_blank" rel="noopener noreferrer">
          Open Wellfound <Icon name="external" size={16} />
        </a>
        </div>
      </div>
    </Dialog>
  );
}

export function Badge({ status }: { status: Status }) {
  return (
    <span className={`status-badge status-${status}`}>
      <span />
      {labels[status]}
    </span>
  );
}
export function Monogram({
  company,
  large = false,
}: {
  company: string;
  large?: boolean;
}) {
  const initials = (company || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  const hue =
    (company || "")
      .split("")
      .reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5;
  return (
    <span
      className={`monogram tone-${hue}${large ? " large" : ""}`}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function JobDetail({
  id,
  session,
  onClose,
  onSaved,
  onExpired,
}: {
  id: number;
  session: Session;
  onClose: () => void;
  onSaved: () => void;
  onExpired: () => void;
}) {
  const [job, setJob] = useState<Job | null>(null);
  const [status, setStatus] = useState<Status>("saved");
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [priority, setPriority] = useState<Job["priority"]>("none");
  const [reminderDraft, setReminderDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const localReminder = (value: string | null, sent: boolean) => {
    if (!value || sent) return "";
    const time = new Date(value);
    return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const reminderDirty = !!job && reminderDraft !== localReminder(job.reminderAt, job.reminderSent);
  const labelsDirty = job && (tags !== (job.tags || []).join(", ") || priority !== (job.priority || "none"));
  const dirty = job && (labelsDirty || status !== job.status || notes !== (job.notes || "") || reminderDirty);
  const [confirmClose, setConfirmClose] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api<{ application: Job }>(`/applications/${id}`, session.token, {
      signal: controller.signal,
    })
      .then(({ application }) => {
        setJob(application);
        setStatus(application.status);
        setNotes(application.notes || "");
        setTags((application.tags || []).join(", "));
        setPriority(application.priority || "none");
        setReminderDraft(localReminder(application.reminderAt, application.reminderSent));
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          if (error instanceof ApiError && error.status === 401) onExpired();
          else setError(error.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, session.token, retry]);
  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let application = job!;
      if (labelsDirty || status !== application.status || notes !== (application.notes || "")) {
        ({ application } = await api<{ application: Job }>(
          `/applications/${id}`,
          session.token,
          { method: "PATCH", body: JSON.stringify({ status, notes, priority,
            tags: tags.split(",").map(tag => tag.trim()).filter(Boolean) }) },
        ));
        setJob(application);
      }
      if (reminderDirty) {
        const reminderAt = reminderDraft ? new Date(reminderDraft).toISOString() : null;
        ({ application } = await api<{ application: Job }>(
          `/applications/${id}/reminder`, session.token,
          { method: "PUT", body: JSON.stringify({ reminderAt }) },
        ));
      }
      setJob(application);
      setStatus(application.status);
      setNotes(application.notes || "");
      setTags((application.tags || []).join(", "));
      setPriority(application.priority || "none");
      setReminderDraft(localReminder(application.reminderAt, application.reminderSent));
      setMessage("Changes saved.");
      setConfirmClose(false);
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onExpired();
      else setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function cleanDescription() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { application, changed } = await api<{ application: Job; changed: boolean }>(
        `/applications/${id}/clean-description`, session.token, { method: "POST" },
      );
      setJob(application);
      setMessage(changed ? "Page clutter removed from the description." : "Description is already clean.");
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onExpired();
      else setError((error as Error).message);
    } finally { setBusy(false); }
  }
  return (
    <Dialog
      title="Application details"
      drawer
      onClose={() => {
        if (busy) return;
        if (dirty) setConfirmClose(true);
        else onClose();
      }}
    >
      {loading ? (
        <div className="detail-loading" role="status">
          Loading application…
        </div>
      ) : !job ? (
        <div className="detail-loading">
          <p role="alert">{error}</p>
          <button
            className="button secondary"
            onClick={() => setRetry(retry + 1)}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="drawer-body">
            <div className="detail-company">
              <Monogram company={job.snapshot.company} large />
              <div>
                <span>{job.snapshot.company || "Company not listed"}</span>
                <Badge status={job.status} />
              </div>
            </div>
            <h2>{job.snapshot.title}</h2>
            <div className="job-facts">
              <span>
                <Icon name="pin" size={16} />
                {job.snapshot.location || "Location not listed"}
              </span>
              <span>
                <Icon name="clock" size={16} />
                Saved {date(job.createdAt)}
              </span>
            </div>
            <a
              className="listing-link"
              href={job.snapshot.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              View {jobSites[job.snapshot.sourceWebsite || "linkedin"]} listing
              <Icon name="external" size={15} />
            </a>
            <div className="detail-fields">
              <div>
                <span>Salary</span>
                <strong>{job.snapshot.salaryText || "Not listed"}</strong>
              </div>
              {job.snapshot.details && (
                <div>
                  <span>Job details</span>
                  <strong>{job.snapshot.details}</strong>
                </div>
              )}
            </div>
            <section className="detail-section">
              <h3>Update application</h3>
              <label htmlFor="job-status">Application status</label>
              <select
                id="job-status"
                value={status}
                disabled={busy}
                onChange={(event) => {
                  setStatus(event.target.value as Status);
                  setMessage("");
                }}
              >
                {statuses.map((status) => (
                  <option key={status} value={status}>
                    {labels[status]}
                  </option>
                ))}
              </select>
              <label htmlFor="job-priority">Priority</label>
              <select id="job-priority" value={priority} disabled={busy}
                onChange={event => setPriority(event.target.value as Job["priority"])}>
                <option value="none">No priority</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <label htmlFor="job-tags">Tags</label>
              <input id="job-tags" value={tags} disabled={busy} placeholder="Remote, Frontend"
                aria-describedby="tags-help" onChange={event => setTags(event.target.value)} />
              <small className="notes-hint" id="tags-help">Separate up to 10 tags with commas.</small>
              <label htmlFor="job-notes">Your notes</label>
              <textarea
                id="job-notes"
                rows={4}
                maxLength={10000}
                disabled={busy}
                value={notes}
                onChange={(event) => {
                  setNotes(event.target.value);
                  setMessage("");
                }}
                placeholder="A contact, a question, something to remember…"
              />
              <small className="notes-hint">
                Only visible in your account.
              </small>
            </section>
            <section className="detail-section reminder-section">
              <h3>Email reminder</h3>
              <p className="reminder-intro">Choose when to get one follow-up email at {session.email}.</p>
              <label htmlFor="job-reminder">Date and time</label>
              <input
                id="job-reminder"
                type="datetime-local"
                value={reminderDraft}
                min={localReminder(new Date(Date.now() + 60_000).toISOString(), false)}
                disabled={busy}
                onChange={(event) => { setReminderDraft(event.target.value); setMessage(""); }}
              />
              {job.reminderAt && !job.reminderSent && (
                <div className="reminder-current">
                  <span>Scheduled for {new Date(job.reminderAt).toLocaleString()}</span>
                  <button className="text-button" type="button" disabled={busy} onClick={() => setReminderDraft("")}>Cancel reminder</button>
                </div>
              )}
              {job.reminderAt && job.reminderSent && <small className="notes-hint">Reminder sent. Choose a new time to schedule another.</small>}
              {reminderDirty && <small className="notes-hint">Save changes to update this reminder.</small>}
            </section>
            <section className="detail-section">
              <div className="section-heading">
                <h3>About the role</h3>
                {(job.snapshot.sourceWebsite || "linkedin") === "linkedin" && <button className="text-button" disabled={busy} onClick={cleanDescription}>Remove page clutter</button>}
              </div>
              <p className="description">
                {job.snapshot.description ||
                  "No description was captured for this job. You can still open the original listing above."}
              </p>
            </section>
            {!!job.history?.length && (
              <section className="detail-section">
                <h3>Application history</h3>
                <ul className="history">
                  {job.history.map((entry) => (
                    <li key={entry.id}>
                      <span className={`history-dot status-${entry.status}`} />
                      <span>{labels[entry.status]}</span>
                      <time dateTime={entry.changedAt}>
                        {date(entry.changedAt)}
                      </time>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <div className="drawer-footer">
            {error && (
              <p className="error-message" role="alert">
                {error}
              </p>
            )}
            {message && (
              <p className="success-message" role="status">
                <Icon name="check" size={16} />
                {message}
              </p>
            )}
            {confirmClose ? (
              <div className="discard-prompt">
                <span>You have unsaved changes.</span>
                <button className="text-button" onClick={onClose}>
                  Discard and close
                </button>
                <button
                  className="button secondary"
                  onClick={() => setConfirmClose(false)}
                >
                  Keep editing
                </button>
              </div>
            ) : (
              <>
                <span className="save-hint">
                  {dirty ? "Unsaved changes" : "All changes saved"}
                </span>
                <button
                  className="button primary"
                  disabled={busy || !dirty}
                  onClick={save}
                >
                  {busy ? "Saving…" : "Save changes"}
                  <Icon name="check" size={17} />
                </button>
              </>
            )}
          </div>
        </>
      )}
    </Dialog>
  );
}
