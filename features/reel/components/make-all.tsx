"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Square, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status-dot";
import { JobLine } from "@/components/ui/job-line";
import { LoadingDots } from "@/components/loading-dots";
import { oneShot } from "@/features/shot/actions/shot";
import { selectShot } from "@/features/shot/actions/shots";
import { clayFrameMax } from "@/features/shot/state";
import { shotCapturer, type Capturer } from "@/features/shot/components/shot-keyframes";
import type { AutopilotStep } from "@/lib/store";
import { makeAllShots, markStep, pickBest, stopAutopilot } from "../actions/autopilot";
import { exportReel, saveReel } from "../actions/reel";
import { wait } from "./autopilot";

type Plan = Awaited<ReturnType<typeof makeAllShots>>;
// column: one column of the Film board run for every shot (its keys, its takes, its pick), on
// its own: the page drives it the same way but the saved Make all queue is left alone.
export type Column = "keys" | "take" | "pick";
type Run = { id: string; plan: Plan; steps: AutopilotStep[]; running: boolean; error: string | null; column?: Column };

// The run lives here, not in the Film component: selecting each shot remounts Film (one per
// shot), and the run goes on across them. Film reads it and shows where it stands.
let run: Run | null = null;
let stopped = false;
let go: { refresh: () => void; push: (href: string) => void } | null = null;
const listeners = new Set<() => void>();
const set = (r: Run | null) => ((run = r), listeners.forEach((l) => l()));
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// After a shot is selected the page draws its stage again: wait for that shot's capturer.
async function capturerAfter(before: Capturer | null) {
  for (let t = 0; t < 40; t++) {
    const c = shotCapturer();
    if (c && c !== before) return c;
    await sleep(250);
  }
  return shotCapturer();
}

// What Shot does on a shot: select it, draw what is out of date in the browser, then paint (and
// shoot `tries` takes, unless keysOnly).
async function shoot(r: Run, shot: Plan["shots"][number], tries: number, keysOnly = false) {
  const before = shotCapturer();
  await selectShot(r.id, shot.id);
  go?.refresh();
  const c = await capturerAfter(before);
  const character = shot.kind === "character";
  const form = new FormData();
  if (c && !c.keysCurrent) (await c.capture("keys")).forEach((b, k) => form.set(`key${k}`, new File([b], `key${k}.jpg`, { type: "image/jpeg" })));
  if (c && !character && !c.clayCurrent) {
    const frames = await c.capture("clay");
    if (frames.some((b) => b.size >= clayFrameMax(frames.length))) throw new Error("A camera guide frame came out too big to send; shorten the move.");
    frames.forEach((b, k) => form.set(`f${k}`, new File([b], `${k}.jpg`, { type: "image/jpeg" })));
  }
  await oneShot(r.id, form, { beats: shot.beats, tries, expression: shot.expression, fromKey: character, keysOnly });
}

async function step(r: Run, i: number) {
  const st = r.steps[i];
  const shot = r.plan.shots.find((s) => s.id === st.shot);
  const mark = (status: AutopilotStep["status"], error?: string) => {
    r.steps[i] = { ...st, status, error };
    set({ ...r, steps: [...r.steps] });
    return r.column ? undefined : markStep(r.id, { step: i, status, error });
  };
  await mark("running");
  if (st.kind === "keys" && shot) {
    // Make all paints and shoots in one go; the Key 1 column paints only.
    await shoot(r, shot, r.steps.filter((s) => s.shot === shot.id && s.kind === "take").length || 1, r.column === "keys");
    await wait(r.id, "keyframes");
  } else if (st.kind === "take" && r.column && shot) {
    await shoot(r, shot, COLUMN_TAKES);
    await wait(r.id, "shot");
  } else if (st.kind === "take") {
    // One job shoots every take of the shot: the first take step waits for it.
    if (st.n === 1) await wait(r.id, "shot");
  } else if (st.kind === "pick") {
    if (r.column) await selectShot(r.id, st.shot);
    await pickBest(r.id, st.shot);
  } else if (st.kind === "export") {
    await saveReel(r.id, { order: r.plan.order, joins: r.plan.joins });
    await exportReel(r.id);
    await wait(r.id, "reel");
  }
  await mark("done");
  go?.refresh();
}

async function drive(r: Run) {
  stopped = false;
  set({ ...r, running: true, error: null });
  for (let i = 0; i < r.steps.length; i++) {
    if (stopped) break;
    if (run!.steps[i].status === "done") continue;
    try {
      await step(run!, i);
    } catch (e) {
      const msg = (e as Error).message;
      if (!r.column) await markStep(r.id, { step: i, status: "error", error: msg.slice(0, 500) }).catch(() => {});
      const name = r.plan.shots.find((s) => s.id === r.steps[i].shot)?.name ?? "Reel";
      run!.steps[i] = { ...run!.steps[i], status: "error", error: msg };
      set({ ...run!, steps: [...run!.steps], running: false, error: `${name}: ${msg}` });
      return;
    }
  }
  const done = run!.steps.every((s) => s.status === "done");
  set({ ...run!, running: false });
  if (done && !r.column) go?.push(`/p/${r.id}/export`);
}

const COLUMN_TAKES = 2;
// The Film board's column head: that one step for every shot it applies to, in the shot list's
// order, through the same runner as Make all (stop, Try again and the step dots work the same).
export function runColumn(id: string, column: Column, shots: Plan["shots"]) {
  if (run?.id === id && run.running) return;
  const steps: AutopilotStep[] = shots.map((s) => ({ shot: s.id, kind: column, ...(column === "take" && { n: 1 }), status: "todo" }));
  if (!steps.length) return;
  void drive({ id, plan: { steps, shots, order: [], joins: [] }, steps, running: true, error: null, column });
}

// Where this project's run stands (Make all or a board column), for the board to draw.
export function useMakeAll(id: string) {
  const r = useSyncExternalStore(subscribe, () => run, () => null);
  return r?.id === id ? r : null;
}

const label = (r: Run, s: AutopilotStep) => {
  const name = r.plan.shots.find((x) => x.id === s.shot)?.name ?? s.shot;
  if (r.column === "take") return `${name}: ${COLUMN_TAKES} takes`;
  return s.kind === "export" ? "Cut the reel" : s.kind === "keys" ? `${name}: frames` : s.kind === "take" ? `${name}: take ${s.n}` : `${name}: best take picked`;
};

// Make all shots, on Film: every shot shot with 2 takes, the best one picked, the reel cut; then
// the reel page. Keep the page open while it runs (the reel page offers Resume if it closes).
export function MakeAll(props: { projectId: string; busy?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    go = { refresh: router.refresh, push: router.push };
  }, [router]);
  const mine = useMakeAll(props.projectId);
  const start = () =>
    void makeAllShots(props.projectId).then(
      (plan) => drive({ id: props.projectId, plan, steps: plan.steps, running: true, error: null }),
      (e: Error) => set({ id: props.projectId, plan: { steps: [], shots: [], order: [], joins: [] }, steps: [], running: false, error: e.message }),
    );
  const current = mine?.steps.find((s) => s.status === "running");
  const doneCount = mine?.steps.filter((s) => s.status === "done").length ?? 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={props.busy || mine?.running} onClick={start} title="Every shot: its frames, 2 takes, the best take picked; then the reel is cut">
          {mine?.running ? <LoadingDots /> : <Wand2 data-icon="inline-start" />}
          Make all shots
        </Button>
        <span className="text-xs text-muted-foreground">2 takes each, the best picked, then the reel</span>
        {mine?.running && (
          <Button size="sm" variant="ghost" onClick={() => ((stopped = true), mine.column || void stopAutopilot(props.projectId))}>
            <Square data-icon="inline-start" />
            Stop after this step
          </Button>
        )}
        {mine && !mine.running && mine.error && mine.steps.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => void drive({ ...mine, steps: mine.steps.map((s) => (s.status === "error" ? { ...s, status: "todo", error: undefined } : s)) })}>
            <RotateCcw data-icon="inline-start" />
            Try again
          </Button>
        )}
      </div>
      {mine && mine.steps.length > 0 && (
        <div aria-label="Make all shots" className="flex flex-col gap-1">
          {current && <JobLine status="running" message={`${doneCount} of ${mine.steps.length} · ${label(mine, current)}`} />}
          <ol className="flex flex-wrap gap-x-3 gap-y-1">
            {mine.steps.map((s, i) => (
              <li key={i}>
                <StatusDot on={s.status === "done"} pending={s.status === "running"} label={label(mine, s)} />
              </li>
            ))}
          </ol>
        </div>
      )}
      {mine?.error && <JobLine status="error" message={mine.error} />}
    </div>
  );
}
