import { useEffect, useState } from "react";
import { api, ApiError, labels, jobSites, type JobSite, type Status } from "./api";
import { Badge, Dialog } from "./Dialogs";
import { Icon } from "./Icons";
import "./duplicates.css";

type Candidate = {
  sourceWebsite?: JobSite;
  id: number; revision: string; status: Status; company: string; title: string;
  location: string; externalId: string; createdAt: string; pending: boolean;
  tags: string[]; priority: string;
};
type Pair = [Candidate, Candidate];
const ref = ({id, revision}: Candidate) => ({ id, revision });
const listing = (job: Candidate) => job.externalId ? jobSites[job.sourceWebsite || "linkedin"] + " #" + job.externalId : "Job #" + job.id;

export default function Duplicates({ token, version, open, expired }: {
  token: string; version: number; open: (id: number) => void; expired: () => void;
}) {
  const [pairs, setPairs] = useState<Pair[]>();
  const [review, setReview] = useState<Pair>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  function refresh() {
    setError("");
    setPairs(undefined);
    setRevision(value => value + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    api<{ pairs: Pair[] }>("/duplicates", token, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setPairs(result.pairs); })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) expired();
        else setError(err.message);
      });
    return () => controller.abort();
  }, [token, version, revision]);

  async function resolve([primary, other]: Pair, action: "merge" | "separate") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/duplicates", token, { method: "POST",
        body: JSON.stringify({ action, primary: ref(primary), other: ref(other) }) });
      setNotice(action === "merge"
        ? `Merged into ${listing(primary)}. Find ${listing(other)} in Archived.`
        : "Kept both jobs. This pair won’t appear again.");
      setReview(undefined);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) expired();
      else setError(err instanceof Error ? err.message : "Could not save your choice.");
    } finally { setBusy(false); }
  }

  return <div className="duplicates">
    <div className="page-heading">
      <h1>Possible duplicates</h1>
      <button className="text-button refresh" disabled={busy} onClick={refresh}><Icon name="refresh" size={16} />Refresh</button>
    </div>
    <p>Listings with the same title and company. Compare locations and job details before merging.</p>
    {notice && <p role="status">{notice}</p>}
    {error && !review && <p role="alert">{error}</p>}
    {!pairs && !error && <p role="status">Checking applications…</p>}
    {pairs?.length === 0 && <p className="pair-empty">No matching jobs to review.</p>}
    {pairs?.length === 25 && <p>Showing 25 pairs. More matches may appear as you review.</p>}
    {pairs?.map(pair => <section className="pair" key={pair.map(job => job.id).join("-")}>
      <div className="pair-heading">
        <div><h2>{pair[0].title}</h2><span>{pair[0].company}</span></div>
        <button className="text-button" disabled={busy} onClick={() => resolve(pair, "separate")}>Keep both</button>
      </div>
      <div className="pair-grid">{pair.map((job, index) => (
        <article key={job.id}>
          <Badge status={job.status} />
          <strong>{job.location || "Location not listed"}</strong>
          <span>{listing(job)} · Saved {new Date(job.createdAt).toLocaleDateString()}</span>
          {job.pending && <span>Reminder pending</span>}
          <div className="job-labels">
            {(job.priority || "none") !== "none" && <b data-priority={job.priority || "none"}>{job.priority || "none"} priority</b>}
            {(job.tags || []).map(tag => <b key={tag}>{tag}</b>)}
          </div>
          <footer>
            <button className="text-button" disabled={busy} onClick={() => open(job.id)}>View details</button>
            <button className="button secondary" disabled={busy}
              onClick={() => { setError(""); setReview([job, index ? pair[0] : pair[1]]); }}>Merge into this job</button>
          </footer>
        </article>
      ))}</div>
    </section>)}
    {review && <Dialog title="Review merge" onClose={() => { if (!busy) { setReview(undefined); setError(""); } }}>
      <div className="merge-review">
        <h3>{review[0].title} at {review[0].company}</h3>
        <p>Keep <strong>{listing(review[0])}</strong> with its {labels[review[0].status]} status, dates, priority and reminder. Combine both jobs’ notes and tags here.</p>
        <p>Move <strong>{listing(review[1])}</strong> to Archived with its original details and history intact.</p>
        {review[1].pending && <p role="alert">Keep the job with the reminder or cancel its reminder before archiving it.</p>}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="button secondary" disabled={busy} onClick={() => { setReview(undefined); setError(""); }}>Cancel</button>
          <button className="button primary" disabled={busy || review[1].pending}
            onClick={() => resolve(review, "merge")}>{busy ? "Merging…" : "Confirm merge"}</button>
        </footer>
      </div>
    </Dialog>}
  </div>;
}
