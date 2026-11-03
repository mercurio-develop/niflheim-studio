"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Columns2, Dices, Download, Lock, LockOpen, RotateCcw, Square, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { FadeImage } from "@/components/fade-image";
import { MagneticField } from "@/components/magnetic-field";
import type { Job, StageOff, Take, TakeGuide } from "@/lib/store";
import { goodTake } from "@/lib/score";
import { Compare } from "./compare";

// What guided a take, as saved (actions/shot.ts), or read from an older take's layout and kind.
export const GUIDES: Record<TakeGuide, string> = { sheet: "sheet only", "sheet+key1": "sheet + key 1", layout: "clay clip", "layout+end": "clay clip + last key", keys: "keys" };
export const guideOf = (t: Take): TakeGuide => t.guide ?? (t.layout ? "layout" : t.kind === "character" ? "sheet" : "keys");
const guideLine = (t: Take) => (/^[A-Z]_[A-Z]( |$)/.test(t.keys) ? `chained ${t.keys.split(" ").join(" + ")}` : GUIDES[guideOf(t)]);
const scoreLine = (t: Take) => (t.score ? (goodTake(t.score, t.frames) ? "steady" : `pops in ${t.score.popins}/${t.frames} frames`) : null);
const two = (n: number) => String(n).padStart(2, "0");
const STAGE_OFF: Record<StageOff, string> = { moving: "a moving shot", keys: "the keys were missing or out of date", off: "Start from the first frame was off" };
// What a take was sent, as it saved it, so turning someone on or off later does not change it: who and
// what was on the stage (setup.in, the main character first), the pose from its prompt ("They …",
// "Halfway through, they …"; never the walk) and what guided it.
function sentOf(t: Take) {
  const said = t.prompt ?? "";
  const pose = [/(?:^|[.!?]\s)They (?!walk steadily across the ground)([^.]+)\./.exec(said)?.[1], /Halfway through, they ([^.]+)\./.exec(said)?.[1]].filter(Boolean).join(", then ");
  return { in: t.setup?.in ?? [], pose, expression: t.setup?.expression };
}

// The takes rail beside the player: takes 01..N, one shown at a time (‹ n/N ›, or Up and Down), Enter
// or Choose makes it the shot's chosen take (pickTake: the one the reel plays and the next shot starts
// from). A finished take is not chosen by itself: a shot without a chosen take is not done.
// Recreate shoots the take again from its seed and setup; Try again from its setup on a new seed.
export function TakesRail(props: {
  projectId: string;
  takes: Take[];
  picked?: number;
  shotNo?: number;
  running: React.ReactNode;
  busy: boolean;
  canShoot: boolean;
  error: string | null;
  pendingChanges?: string[];
  lockedCamera?: { take: number; sentence: string } | null;
  onUnlockCamera?: () => void;
  onChoose: (i: number) => void;
  onRecreate: (i: number) => void;
  onTryAgain: (i: number) => void;
  onDelete?: (i: number) => void;
}) {
  const { takes, picked } = props;
  const n = takes.length;
  // The take shown: the chosen one at first, the newest when a take lands.
  const [at, setAt] = useState(picked ?? n - 1);
  const [seen, setSeen] = useState(n);
  if (seen !== n) {
    setSeen(n);
    setAt(n > seen ? n - 1 : Math.min(at, n - 1));
  }
  const i = Math.max(0, Math.min(at, n - 1));
  const t = takes[i];
  const flip = (d: number) => n && setAt((i + d + n) % n);
  const [compare, setCompare] = useState(false);
  // B: the chosen take beside another, else the take before the one shown.
  const other = picked !== undefined && picked !== i ? picked : (i - 1 + n) % n;
  const choose = (k: number) => !props.busy && takes[k] && !takes[k].draft && k !== picked && props.onChoose(k);

  // Up and Down flip, Enter chooses: from anywhere on the page but a field, a button or a dialog.
  const rail = useRef<HTMLDivElement>(null);
  const [dialog, ask] = useConfirm();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !n) return;
      const el = e.target as HTMLElement | null;
      const inRail = !!el && rail.current?.contains(el);
      if (el && !inRail && el !== document.body) return;
      if (inRail && el !== rail.current && e.key === "Enter") return;
      if (document.querySelector("[aria-modal]")) return;
      if (e.key === "ArrowUp") flip(-1);
      else if (e.key === "ArrowDown") flip(1);
      else if (e.key === "Enter") choose(i);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  return (
    <div ref={rail} data-tour="takes-rail" tabIndex={-1} aria-label="Takes rail" className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 outline-none">
      {dialog}
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Takes</span>
        {n > 0 && (
          <>
            <Button size="icon-xs" variant="ghost" aria-label="Previous take" disabled={n < 2} onClick={() => flip(-1)}>
              <ChevronLeft />
            </Button>
            <span className="font-mono text-xs text-foreground" aria-live="polite">
              {two(i + 1)}/{two(n)}
            </span>
            <Button size="icon-xs" variant="ghost" aria-label="Next take" disabled={n < 2} onClick={() => flip(1)}>
              <ChevronRight />
            </Button>
          </>
        )}
      </div>
      {props.running}
      {props.pendingChanges && props.pendingChanges.length > 0 && (
        <p className="rounded-md border border-border/60 bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
          Next take: <span className="text-foreground">{props.pendingChanges.join(" · ")}</span>
        </p>
      )}
      {t ? (
        <>
          <video key={t.video} src={file(t.video)} controls loop playsInline preload="metadata" className="aspect-[768/448] w-full rounded-md bg-black" />
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono text-foreground">Take {two(i + 1)}</span>
            {i === picked && (
              <span className="inline-flex items-center gap-0.5 text-primary">
                <Check className="size-3" />
                chosen
              </span>
            )}
            {t.draft && <span>· draft, half size</span>}
            <span>· {guideLine(t)}</span>
            {scoreLine(t) && <span title={t.score && `Camera travel ${t.score.travel.toFixed(0)} px of flow; frames where something appears out of nowhere: ${t.score.popins} of ${t.frames}, worst spike ${t.score.worst.toFixed(1)}`}>· {scoreLine(t)}</span>}
            <span className="font-mono text-[10px]">· seed {t.seed}</span>
          </div>
          {(() => {
            const sent = sentOf(t);
            const rows: [string, string][] = [
              ["Who and props", t.setup ? sent.in.join(", ") || "no one" : "not kept (an older take)"],
              ...(sent.pose ? [["Pose", sent.pose] as [string, string]] : []),
              ...(sent.expression ? [["Expression", sent.expression] as [string, string]] : []),
              ["Guide", guideLine(t)],
              ...(t.stageOff ? [["First frame", STAGE_OFF[t.stageOff]] as [string, string]] : []),
            ];
            return (
              <dl aria-label={`What take ${two(i + 1)} was sent`} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs leading-snug">
                {rows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="min-w-0 text-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
            );
          })()}
          <div className="flex flex-wrap gap-1">
            <Button data-tour="take-choose" size="sm" variant={i === picked ? "outline" : "default"} aria-pressed={i === picked} disabled={props.busy || t.draft || i === picked} onClick={() => choose(i)} title={t.draft ? "A draft is not chosen: shoot it full first" : "This take is the shot's: the reel plays it and the next shot starts on its last frame (Enter)"}>
              <Check data-icon="inline-start" />
              {i === picked ? "Chosen" : "Choose"}
            </Button>
            <Button size="sm" variant="ghost" disabled={!props.canShoot || !t.setup} onClick={() => props.onRecreate(i)} title={t.setup ? `Shoot it again: seed ${t.seed} and what it was made from (the camera stays as it is now)` : "An older take: it did not keep what it was made from"}>
              <RotateCcw data-icon="inline-start" />
              Recreate
            </Button>
            <Button size="sm" variant="ghost" disabled={n < 2} onClick={() => setCompare(true)} title={n < 2 ? "Shoot a second take to compare" : `Take ${two(i + 1)} and take ${two(other + 1)} at the same frame, side by side or as a wipe`}>
              <Columns2 data-icon="inline-start" />
              Compare
            </Button>
            <Button size="sm" variant="ghost" disabled={!props.canShoot || !t.setup} onClick={() => props.onTryAgain(i)} title={t.setup ? "Shoot it again from what it was made from, on a new seed" : "An older take: it did not keep what it was made from"}>
              <Dices data-icon="inline-start" />
              Try again
            </Button>
            <a href={file(t.video)} download={`shot-${props.shotNo ?? "shot"}_take-${two(i + 1)}_seed-${t.seed}.mp4`} className={buttonVariants({ variant: "ghost", size: "sm" })} title={`Download take ${two(i + 1)}`}>
              <Download data-icon="inline-start" />
              Download
            </a>
            {props.onDelete && (
              <Button size="sm" variant="ghost" disabled={props.busy} onClick={async () => (await ask({ title: `Delete take ${two(i + 1)}?`, body: "Its video is removed from the project. This can't be undone.", action: "Delete take" })) && props.onDelete!(i)} title={`Delete take ${two(i + 1)}`}>
                <Trash2 data-icon="inline-start" />
                Delete
              </Button>
            )}
          </div>
          {props.lockedCamera && (
            <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 p-2 text-xs" role="group" aria-label="Locked camera">
              <Lock className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <p className="min-w-0 flex-1 text-muted-foreground">
                <span className="font-medium text-foreground">Camera locked (Take {props.lockedCamera.take + 1}):</span> {props.lockedCamera.sentence}
              </p>
              {props.onUnlockCamera && (
                <Button size="sm" variant="ghost" disabled={props.busy} onClick={props.onUnlockCamera}>
                  <LockOpen data-icon="inline-start" />
                  Unlock
                </Button>
              )}
            </div>
          )}
          {picked === undefined && <p className="text-xs text-muted-foreground">Not done: choose a take for this shot.</p>}
          <ol aria-label="Every take" className="flex flex-col gap-1.5">
            {takes.map((x, k) => (
              <li key={x.video}>
                <button type="button" aria-current={k === i} onClick={() => setAt(k)} onDoubleClick={() => choose(k)} className="flex w-full min-w-0 items-center gap-2.5 rounded-md border border-transparent px-1.5 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted aria-[current=true]:border-border aria-[current=true]:bg-muted">
                  <span className="font-mono text-foreground">{two(k + 1)}</span>
                  {x.strip ? <FadeImage src={file(x.strip)} alt="" className="h-8 w-20 shrink-0 rounded-sm border object-cover object-left" /> : <span className="h-8 w-20 shrink-0 rounded-sm border bg-black" />}
                  <span className="min-w-0 flex-1 truncate">
                    {x.draft ? "draft · " : ""}
                    {guideLine(x)}
                    {scoreLine(x) ? ` · ${scoreLine(x)}` : ""}
                  </span>
                  {k === picked && <Check aria-label="chosen" className="size-3.5 shrink-0 text-primary" />}
                </button>
              </li>
            ))}
          </ol>
          <p className="text-[10px] text-muted-foreground">↑ ↓ flip · Enter chooses</p>
        </>
      ) : (
        !props.running && <p className="text-xs text-muted-foreground">No takes yet. Shoot on the picture.</p>
      )}
      {props.error && <p className="text-xs text-destructive">{props.error}</p>}
      {compare && n > 1 && <Compare takes={takes} a={i} b={other} file={file} onClose={() => setCompare(false)} />}
    </div>
  );
}

// Where a running take is, from the job's progress line (actions/shot.ts): a Character take first
// draws its sheet (one step), then each take is shot and checked (two steps each); a chain shoots its
// segments, then stitches them. A line that says nothing new keeps the step before.
type Step = { a: number; b: number };
function stepOf(detail: string, character: boolean, last: Step | null): Step {
  const pre = character ? 1 : 0;
  let x: RegExpExecArray | null;
  if ((x = /\((\d+) of (\d+)\)$/.exec(detail))) return { a: +x[1], b: +x[2] + 1 };
  if ((x = /^Pair (\d+) of (\d+)/.exec(detail))) return { a: +x[1], b: +x[2] };
  if ((x = /^Shooting take (\d+) of (\d+)/.exec(detail))) return { a: pre + 2 * +x[1] - 1, b: pre + 2 * +x[2] };
  const b = last?.b ?? pre + 2;
  if ((x = /^Checking take (\d+)/.exec(detail))) return { a: pre + 2 * +x[1], b };
  if (/^Checking the take/.test(detail)) return { a: pre + 2, b };
  if (/ shot in \d+ s$/.test(detail)) return { a: last ? last.a + ((last.a - pre) % 2) : b, b };
  if (/^Stitching/.test(detail)) return { a: b, b };
  return last ?? { a: 1, b };
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// A take on its way: a card the shape of a take, over the frame it starts from, with its place in
// the queue (behind the keyframes it waits for, or on the GPU), step a/b, the time so far against
// the usual, and Stop.
export function PendingTake(props: { job: Job; character: boolean; waiting: boolean; expected: number; preview?: string; onStop: () => unknown }) {
  const detail = props.job.detail ?? "Shooting the take";
  // The step, worked out again each time the line changes, from the step before.
  const [at, setAt] = useState<Step & { detail: string }>(() => ({ ...stepOf(detail, props.character, null), detail }));
  if (at.detail !== detail) setAt({ ...stepOf(detail, props.character, at), detail });
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => (clearTimeout(first), clearInterval(t));
  }, []);
  const [stopping, setStopping] = useState(false);
  const elapsed = now === null ? 0 : Math.max(0, (now - Date.parse(props.job.startedAt)) / 1000);
  return (
    <div role="status" aria-live="polite" aria-label="The take being shot" className="flex flex-col gap-1.5">
      <div className="nifl-fog relative isolate aspect-[768/448] overflow-hidden rounded-md border bg-black">
        {props.preview && <FadeImage src={props.preview} alt="" className="absolute inset-0 -z-20 h-full w-full object-cover opacity-40" />}
        <MagneticField className="-z-10" density={0.6} />
        <span className="absolute left-2 top-2 rounded-md bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground backdrop-blur">
          {props.waiting ? "queued 2 · after the keyframes" : "queued 1 · on the GPU"}
        </span>
        <span className="absolute right-2 top-2 rounded-md bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-foreground backdrop-blur">
          step {at.a}/{at.b}
        </span>
        <p className="absolute inset-x-2 bottom-2 truncate text-xs text-foreground drop-shadow">{props.waiting ? "Waiting for the keyframes" : detail}</p>
      </div>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 font-mono text-xs text-muted-foreground">
          {clock(elapsed)} · {elapsed > props.expected * 1.5 ? "taking longer than usual" : `usually ${clock(props.expected)}`}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={stopping}
          onClick={() => {
            setStopping(true);
            Promise.resolve(props.onStop()).catch(() => setStopping(false));
          }}
        >
          <Square data-icon="inline-start" />
          {stopping ? "Stopping…" : "Stop"}
        </Button>
      </div>
    </div>
  );
}
