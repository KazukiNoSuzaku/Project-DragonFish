// Progress of the first-run model download (several GB). The engine reports progress as JSON
// lines on stdout; Electron forwards them here. Cancelling stops the engine; the partial file
// stays on disk and the next start resumes it.

import type { Download } from "../useBackend";

const GB = 1024 ** 3;

function amount(n: number, unit: Download["unit"]): string {
  return unit === "B" ? `${(n / GB).toFixed(n < 10 * GB ? 2 : 1)} GB` : `${n} files`;
}

function duration(seconds: number): string {
  if (seconds < 60) return "less than a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min`;
  return `about ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * Seconds until the download finishes, or null when there is no sensible estimate yet.
 *
 * `download.done` / `download.total` are bytes (or files), `download.startedAt` is when this
 * run began (ms, Date.now()), and `download.startedDone` is how much was already on disk then
 * (a resumed download starts part-way).
 */
export function estimateSecondsLeft(download: Download, now: number): number | null {
  const { done, total, unit, startedAt, startedDone } = download;
  if (unit !== "B" || !total || done >= total) return null;
  // Average speed over this run only: a resumed download starts part-way, and counting the
  // bytes already on disk would make it look impossibly fast. A whole-run average is steadier
  // than a recent-speed one, which matters more here than reacting to every speed change.
  const seconds = (now - startedAt) / 1000;
  const fetched = done - startedDone;
  if (seconds < 3 || fetched < 1024 ** 2) return null; // too early: the estimate would be noise
  return (total - done) / (fetched / seconds);
}

interface Props {
  download: Download;
  status: string | null;
  onCancel: () => void;
}

export function DownloadScreen({ download, status, onCancel }: Props) {
  const { done, total, unit, name } = download;
  const fraction = total ? Math.min(1, done / total) : null;
  const left = estimateSecondsLeft(download, Date.now());
  return (
    <div className="download">
      <h2>Downloading the model</h2>
      <p className="download-name">{name || status}</p>
      <div
        className={`progress ${fraction === null ? "indeterminate" : ""}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}
      >
        <div className="progress-fill" style={{ width: `${(fraction ?? 0.3) * 100}%` }} />
      </div>
      <p className="download-numbers">
        {amount(done, unit)}
        {total ? ` of ${amount(total, unit)} (${Math.floor((fraction ?? 0) * 100)}%)` : ""}
        {left !== null && ` · ${duration(left)} left`}
      </p>
      <p className="settings-help">First use only. If you cancel, the download carries on from here next time.</p>
      <button className="btn" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
