"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Clapperboard, Download, RotateCcw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { LoadingDots } from "@/components/loading-dots";
import { Section } from "@/components/section";
import { JobPoller } from "@/features/wizard/components/job-poller";
import { JobStatus } from "@/features/wizard/components/job-status";
import { NextBar } from "@/features/wizard/components/next-bar";
import type { Job, Join } from "@/lib/store";
import { cn } from "@/lib/utils";
import { exportReel, redoSeam, saveReel, seamStates } from "../actions/reel";
import { ClipEffects } from "./clip-effects";

export type ReelRow = { shot: string; name: string; video: string | null; draft?: boolean; effects?: { made: string[]; use: string | null } | null; fxJob?: Job; seed?: { frame: string; from: string; current: boolean } | null }; // video: the picked take
const JOINS: { id: Join; label: string }[] = [
  { id: "cut", label: "Cut" },
  { id: "fade", label: "Fade" },
  { id: "dip", label: "Dip to black" },
  { id: "seam", label: "Seam" },
];
type SeamState = { at: number; video: string | null; seed: number | null };

// Step 04, Reel: the shots' picked takes in order, how each joins the next, and one MP4 of it all.
// Shots without a picked take (or with a draft picked) are listed but left out of the reel.
export function ReelStep(props: { projectId: string; rows: ReelRow[]; joins: Join[]; export: { video: string; seconds: number; current: boolean } | null; job?: Job; autopilot?: React.ReactNode }) {
  const [rows, setRows] = useState(props.rows);
  const [joins, setJoins] = useState<Join[]>(props.joins);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Each seam join's state (made, or to render on the next export), fetched again whenever the
  // order, the joins, the export or the reel job change.
  const [seams, setSeams] = useState<SeamState[]>([]);
  const [seamsAt, setSeamsAt] = useState(0);
  const seamKey = JSON.stringify([rows.map((r) => r.shot), joins, props.export?.video, props.job?.status, seamsAt]);
  useEffect(() => {
    let live = true;
    seamStates(props.projectId).then((s) => live && setSeams(s), () => live && setSeams([]));
    return () => void (live = false);
  }, [props.projectId, seamKey]);
  const toRender = seams.filter((s) => !s.video).length;
  const redo = (at: number) => start(() => redoSeam(props.projectId, at).then(() => (setError(null), setSeamsAt((n) => n + 1)), (e: Error) => setError(e.message)));
  const running = props.job?.status === "running";
  const busy = pending || running;
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const used = rows.filter((r) => r.video);
  const save = (r: ReelRow[], j: Join[]) => start(() => saveReel(props.projectId, { order: r.map((x) => x.shot), joins: j }).then(() => setError(null), (e: Error) => setError(e.message)));
  const move = (i: number, d: -1 | 1) => {
    const r = [...rows];
    [r[i], r[i + d]] = [r[i + d], r[i]];
    setRows(r);
    save(r, joins);
  };
  const setJoin = (i: number, j: Join) => {
    const next = [...joins];
    while (next.length <= i) next.push("fade");
    next[i] = j;
    setJoins(next);
    save(rows, next);
  };
  // Joins sit between the clips that are used, in order.
  let k = -1;

  const exportLine = props.export
    ? `${props.export.seconds.toFixed(1)} s${!props.export.current ? " · out of date: export again" : toRender ? ` · ${toRender === 1 ? "a seam needs" : `${toRender} seams need`} redoing: export again` : ""}`
    : "Not exported yet";

  // Two blocks (2026-11-03): Order, where the reel is shaped, and Autopilot below it, folded. The
  // big player and the take list beside it went: Shot's Play chain plays the takes joined, and the
  // export downloads from the header.
  return (
    <>
      <JobPoller running={running || props.rows.some((r) => r.fxJob?.status === "running")} />
      <div className="flex min-w-0 flex-col gap-8">
        <div className="nifl-enter flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="font-mono text-xs text-muted-foreground">04 · Reel</span>
            <h1 className="text-2xl font-semibold tracking-tight">The reel</h1>
            <span className="text-xs text-muted-foreground">{used.length} of {rows.length} shots · {exportLine}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {props.export && (
              <a href={file(props.export.video)} download="reel.mp4" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                <Download data-icon="inline-start" />
                Download reel.mp4
              </a>
            )}
            <Button size="sm" disabled={busy || !used.length} title={used.length ? undefined : "Pick a take in at least one shot first"} onClick={() => start(() => exportReel(props.projectId).then(() => setError(null), (e: Error) => setError(e.message)))}>
              {busy ? <LoadingDots /> : <Clapperboard data-icon="inline-start" />}
              {props.export ? "Export again" : "Export"}
            </Button>
          </div>
        </div>
        {running && props.job && <JobStatus message={props.job.detail ?? "Putting the reel together"} startedAt={props.job.startedAt} expected={10} />}
        {props.job?.status === "error" && <p className="text-sm text-destructive">The reel failed: {props.job.error}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <Section id="order" n="1" tone="bg-tone-cyan" title="Order" line="The picked take of each shot, in reel order, and how it leads into the next."
          summary={`${used.length} of ${rows.length} shots have a picked take`}
          open
          className="nifl-enter"
          style={{ "--i": 1 } as React.CSSProperties}
        >
          <ol className="flex flex-col gap-2">
            {rows.map((r, i) => {
              const join = r.video && k >= 0 ? (joins[k] ?? "fade") : null;
              const joinIndex = k;
              if (r.video) k++;
              return (
                <li key={r.shot} className="flex flex-col gap-2">
                  {join && (
                    <div className="flex items-center gap-1.5 pl-2" role="group" aria-label={`Join into ${r.name}`}>
                      <span className="text-[11px] text-muted-foreground">then</span>
                      {JOINS.map((j) => (
                        <button key={j.id} type="button" aria-pressed={join === j.id} disabled={busy} onClick={() => setJoin(joinIndex, j.id)} className={cn("rounded-full border px-2 py-0.5 text-[11px] transition-colors", join === j.id ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:border-ring/60 hover:text-foreground")}>
                          {j.label}
                        </button>
                      ))}
                      {join === "seam" && ((s) => (
                        <span className="flex items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
                          {s?.video ? (
                            <>
                              <video data-preview src={file(s.video)} muted loop playsInline preload="metadata" onMouseEnter={(e) => void e.currentTarget.play()} onMouseLeave={(e) => e.currentTarget.pause()} className="aspect-[768/448] w-12 rounded-sm bg-black" />
                              Seam made · seed {s.seed}
                              <button type="button" disabled={busy} onClick={() => redo(joinIndex)} className="inline-flex items-center gap-1 underline underline-offset-2 disabled:opacity-50">
                                <RotateCcw className="size-3" />
                                Redo
                              </button>
                            </>
                          ) : (
                            "Seam made on export (about 1 s)"
                          )}
                        </span>
                      ))(seams.find((x) => x.at === joinIndex))}
                    </div>
                  )}
                  <div className={cn("flex items-center gap-3 rounded-lg border p-2", !r.video && "opacity-60")}>
                    {r.video ? <video data-preview src={file(r.video)} muted loop playsInline preload="metadata" onMouseEnter={(e) => void e.currentTarget.play()} onMouseLeave={(e) => e.currentTarget.pause()} className="aspect-[768/448] w-36 shrink-0 rounded-md bg-black" /> : <div className="aspect-[768/448] w-36 shrink-0 rounded-md border border-dashed" />}
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{r.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {r.video ? ((use) => (use ? `Picked take · ${use === "refine" ? "refined to HD" : "at night"}` : "Picked take"))(props.rows.find((x) => x.shot === r.shot)?.effects?.use) : (
                          <>
                            {r.draft ? "Draft picked" : "No take picked"} · <Link href={`/p/${props.projectId}/shot`} className="underline underline-offset-2">{r.draft ? "make it full in Shot" : "open in Shot"}</Link>
                          </>
                        )}
                      </span>
                      {/* Effects come fresh from the server (the order is kept here). */}
                      {((fx) => r.video && fx?.effects && <ClipEffects projectId={props.projectId} shot={r.shot} made={fx.effects.made} use={fx.effects.use} job={fx.fxJob} />)(props.rows.find((x) => x.shot === r.shot))}
                    </div>
                    <div className="flex gap-1">
                      <Button size="icon-sm" variant="ghost" aria-label={`Move ${r.name} earlier`} disabled={busy || i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp />
                      </Button>
                      <Button size="icon-sm" variant="ghost" aria-label={`Move ${r.name} later`} disabled={busy || i === rows.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown />
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </Section>
        {props.autopilot}
      </div>
      <NextBar back={{ href: `/p/${props.projectId}/shot`, label: "Shot" }} summary={props.export ? `Reel: ${props.export.seconds.toFixed(1)} s.` : "Export the reel to finish."} next={{ label: "Done", disabled: true }} />
    </>
  );
}
