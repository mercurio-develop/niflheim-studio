"use client";

import { useState, useTransition } from "react";
import { Clock, X } from "lucide-react";
import { LoadingDots } from "@/components/loading-dots";
import { cn } from "@/lib/utils";
import { cancelProjectJob } from "../actions/jobs";

export type QueueRow = { key: string; status: "running" | "queued"; label: string; startedAt: string };

// What the GPU is doing for this project and what waits its turn (lib/jobs.ts queueJob), at the top
// of a step: one job runs at a time, the rest start by themselves in click order. Each can be
// cancelled here; a waiting one just leaves the queue. Shown only while something is active.
export function JobQueue(props: { projectId: string; rows: QueueRow[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!props.rows.length) return null;
  const running = props.rows.filter((r) => r.status === "running");
  const waiting = props.rows.filter((r) => r.status === "queued");
  const cancel = (key: string) => start(() => cancelProjectJob(props.projectId, key).then(() => setError(null), (e: Error) => setError(e.message)));
  const row = (r: QueueRow, i: number) => (
    <li key={r.key} className="flex items-center gap-2 text-xs">
      {r.status === "running" ? <LoadingDots /> : <Clock className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className={cn("min-w-0 flex-1 truncate", r.status === "queued" && "text-muted-foreground")}>
        {r.status === "queued" ? `${i + 1}. ` : ""}
        {r.label}
      </span>
      <button type="button" disabled={pending} onClick={() => cancel(r.key)} aria-label={r.status === "queued" ? `Take ${r.label} out of the queue` : `Cancel ${r.label}`} className="inline-flex items-center gap-1 rounded px-1 text-muted-foreground hover:text-foreground disabled:opacity-50">
        <X className="size-3.5" />
        {r.status === "queued" ? "Remove" : "Cancel"}
      </button>
    </li>
  );
  return (
    <section aria-label="Jobs" aria-live="polite" className="nifl-enter flex flex-col gap-2 rounded-lg border bg-card/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{running.length ? "Working" : "Starting"}</span>
        {waiting.length > 0 && <span className="text-xs text-muted-foreground">{waiting.length} waiting · they start by themselves, one at a time</span>}
      </div>
      <ul className="flex flex-col gap-1">{running.map(row)}</ul>
      {waiting.length > 0 && <ul className="flex flex-col gap-1 border-t pt-2">{waiting.map(row)}</ul>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
