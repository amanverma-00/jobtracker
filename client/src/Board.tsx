import { useState } from "react";
import { labels, statuses, type Job, type Status } from "./api";
import { Badge } from "./Dialogs";

const stages = statuses.filter(status => status !== "archived");
type Card = Pick<Job, "id" | "tags" | "priority" | "status"> & {
  snapshot: Pick<Job["snapshot"], "title" | "company" | "location">;
};

export default function Board({ jobs, open, move }: {
  jobs: Card[];
  open: (id: number) => void;
  move: (id: number, status: Status) => Promise<void>;
}) {
  const [dragging, setDragging] = useState<Card | null>(null);
  const [target, setTarget] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function change(job: Card, status: Status) {
    if (busy || job.status === status) return;
    setBusy(true);
    setMessage("Saving status…");
    try {
      await move(job.id, status);
      setMessage(`${job.snapshot.title} moved to ${labels[status]}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not move job. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <p className="board-help" role="status">{message || "Drag a card or use its status menu to move it."}</p>
    <div className="job-board">
      {stages.map(stage => {
        const cards = jobs.filter(job => job.status === stage);
        return <section key={stage} aria-label={labels[stage]} data-stage={stage}
          className={target === stage ? "lane drop-target" : "lane"}
          onDragOver={event => {
            if (!dragging || dragging.status === stage) return;
            event.preventDefault();
            setTarget(stage);
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(null);
          }}
          onDrop={event => {
            event.preventDefault();
            if (dragging) void change(dragging, stage);
            setDragging(null);
            setTarget(null);
          }}>
          <header><Badge status={stage} />{cards.length}</header>
          {!cards.length && <p>No jobs</p>}
          {cards.map(job => (
            <article className="board-card" key={job.id}>
              <button disabled={busy} draggable={!busy} onClick={() => open(job.id)}
                onDragStart={event => {
                  event.dataTransfer.setData("text/plain", String(job.id));
                  event.dataTransfer.effectAllowed = "move";
                  setDragging(job);
                }}
                onDragEnd={() => { setDragging(null); setTarget(null); }}>
                <span>{job.snapshot.company}</span>
                <strong>{job.snapshot.title}</strong>
                {job.snapshot.location && <small>{job.snapshot.location}</small>}
                <span className="job-labels">
                  {(job.priority || "none") !== "none" && <b data-priority={job.priority || "none"}>{job.priority || "none"} priority</b>}
                  {(job.tags || []).map(tag => <b key={tag}>{tag}</b>)}
                </span>
              </button>
              <select aria-label={`Move ${job.snapshot.title} at ${job.snapshot.company}`}
                disabled={busy} value={job.status}
                onChange={event => void change(job, event.target.value as Status)}>
                {stages.map(s => <option key={s} value={s}>{labels[s]}</option>)}
              </select>
            </article>
          ))}
        </section>;
      })}
    </div>
  </>;
}
