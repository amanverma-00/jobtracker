import { useRef, useState } from "react";
import { api, ApiError } from "./api";
import { Dialog } from "./Dialogs";

type Preview = {
  ready: number; skipped: number; invalid: number; ignored: number; errors: string[];
  sample: { title: string; company: string }[];
};

export default function CsvTransfer({ token, close, expired, saved }: {
  token: string; close: () => void; expired: () => void; saved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [file, setFile] = useState<File>();
  const picker = useRef<HTMLInputElement>(null);

  async function run(task: () => Promise<void>) {
    setError("");
    setMessage("");
    setBusy(true);
    try { await task(); }
    catch (err) {
      if (err instanceof ApiError && err.status === 401) expired();
      else setError(err instanceof Error ? err.message : "Could not process CSV.");
    } finally { setBusy(false); }
  }
  function download(template: boolean) {
    return run(async () => {
      const { csv } = await api<{ csv: string }>(template ? "/csv/export?template=1" : "/csv/export", token);
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      anchor.download = template ? "trackit-template.csv" : "trackit-applications.csv";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
    });
  }
  function upload<T>(action: "preview" | "import", body: File) {
    return api<T>("/csv/" + action, token, {
      method: "POST", headers: { "Content-Type": "text/csv" }, body,
      signal: AbortSignal.timeout(60000),
    });
  }
  function choose(next?: File) {
    setPreview(undefined);
    setFile(next);
    if (!next) return;
    void run(async () => {
      if (next.size > 10 * 1024 * 1024) throw new Error("Choose a CSV up to 10 MB.");
      setPreview(await upload<Preview>("preview", next));
    });
  }
  function confirm() {
    if (!file) return;
    void run(async () => {
      const result = await upload<{ imported: number; skipped: number }>("import", file);
      setMessage(`Imported ${result.imported}. Skipped ${result.skipped} duplicates.`);
      setPreview(undefined);
      setFile(undefined);
      saved();
    });
  }

  return <Dialog title="Import / export" onClose={() => { if (!busy) close(); }}>
    <div className="csv-transfer">
      <h3>Export all applications</h3>
      <p>Includes archived jobs, descriptions, notes, tags and dates. Reminders and status history stay in Trackit.</p>
      <button className="button secondary" disabled={busy} onClick={() => download(false)}>Download CSV</button>
      <h3>Import applications</h3>
      <p>Use a UTF-8 CSV with title and url columns. Use direct LinkedIn, Indeed, Naukri, Wellfound or Greenhouse links and YYYY-MM-DD dates. Up to 5,000 jobs and 10 MB.</p>
      <button className="text-button" disabled={busy} onClick={() => download(true)}>Download template</button>
      <input ref={picker} hidden type="file" accept=".csv,text/csv" aria-label="Choose CSV" disabled={busy}
        onChange={event => { choose(event.target.files?.[0]); event.target.value = ""; }} />
      <button className="button secondary" disabled={busy} onClick={() => picker.current?.click()}>
        {file ? "Choose another CSV" : "Choose CSV"}
      </button>
      {file && <strong>{file.name}</strong>}
      {busy && <p role="status">Processing CSV…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {preview && <>
        <p role="status">{preview.ready} new · {preview.skipped} duplicates · {preview.invalid} invalid</p>
        {!!preview.ignored && <p>Unrecognized columns skipped: {preview.ignored}</p>}
        {!!preview.invalid && <div role="alert">Fix invalid rows and choose the file again.
          {preview.errors.map(issue => <div key={issue}>{issue}</div>)}</div>}
        {!!preview.ready && <>
          <ul>{preview.sample.map((row, i) => <li key={i}>{row.title} · {row.company}</li>)}</ul>
          <p>Existing jobs stay unchanged. For repeated links, only the first row is imported.</p>
          <button className="button primary" disabled={busy || !!preview.invalid} onClick={confirm}>
            Import {preview.ready} {preview.ready === 1 ? "job" : "jobs"}
          </button>
        </>}
      </>}
    </div>
  </Dialog>;
}
