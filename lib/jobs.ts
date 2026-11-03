import { cancelComfyJob } from "./comfy";
import { randomUUID } from "node:crypto";
import { finishOutputs, startRecord, type JobStep } from "./job-sheet";
import { getProject, updateProject, type Job, type Project } from "./store";

// A job is one GPU step for one project, e.g. "concepts" or "swap". It runs in the server
// process (not awaited by the request) and records its state in project.json, so the page can
// poll it and a reload never loses it. ComfyUI queues the GPU work itself; the ComfyUI job id is
// kept so the user can cancel.

// alive(): still this run and not cancelled, checked before a result is written.
// progress(): update the line the UI shows while a multi-step job runs ("Making the side view (3/6)").
export type JobCtx = { track: (comfyJobId: string) => Promise<unknown>; alive: () => Promise<boolean>; progress: (detail: string) => Promise<unknown> };

// Jobs that change the same thing never run at once: building the set moves the floor the
// character is cut out to stand on, so set and stage share one scene lock.
const SHARED: Record<string, { keys: string[]; busy: string }> = {
  set: { keys: ["stage"], busy: "The character is being cut out; wait for it or cancel it first." },
  stage: { keys: ["set"], busy: "The set is being built; wait for it or cancel it first." },
};

// One server run's id, kept on globalThis so a dev reload of this module keeps it. A running or
// queued job from another run (the server restarted mid-job) is stale: nothing will finish it, and
// it used to lock the project for good. It is swept to an error the next time the project is read
// for a job or a page.
const g = globalThis as unknown as { __niflBoot?: string; __niflQueue?: Map<string, Waiting[]> };
type Waiting = { key: string; run: string; begin: () => void };
export const BOOT = (g.__niflBoot ??= randomUUID());
// The jobs waiting their turn, per project, in click order (queueJob). Memory only: a restart
// loses them, and the sweep marks them stopped.
const queues = (g.__niflQueue ??= new Map<string, Waiting[]>());
const live = (j?: Job) => j?.status === "running" || j?.status === "queued";
// A job from before boot was recorded counts as stale once it is 3 hours old (a live one finishes sooner).
const stale = (j: Job) => live(j) && (j.boot ? j.boot !== BOOT : Date.now() - Date.parse(j.startedAt) > 3 * 3600_000);
function sweep(p: Project) {
  for (const [k, j] of Object.entries(p.jobs)) if (stale(j)) p.jobs[k] = { ...j, status: "error", error: "Stopped: the server restarted" };
}
export async function sweepStale(projectId: string) {
  const p = await getProject(projectId);
  if (p && Object.values(p.jobs).some(stale)) await updateProject(projectId, sweep);
}

// The first waiting job starts once nothing runs (a job ended, failed or was cancelled).
async function next(projectId: string) {
  const q = queues.get(projectId);
  if (!q?.length) return;
  let go: Waiting | undefined;
  await updateProject(projectId, (p) => {
    if (Object.values(p.jobs).some((j) => j.status === "running")) return;
    while (q.length && !go) {
      const w = q.shift()!;
      const j = p.jobs[w.key];
      if (j?.run === w.run && j.status === "queued") {
        p.jobs[w.key] = { ...j, status: "running", startedAt: new Date().toISOString() };
        go = w;
      }
    }
  });
  go?.begin();
}

// beside: jobs this one may start next to because it waits for them before it uses the GPU (a
// take waiting on the keyframes it is shot from).
// step: which job-sheet step this job is. Its record (description, workflow or script, input paths)
// is written on the job, a missing input blocks it before any work (so before any Comfy call), and
// the output paths that exist are filled in when it finishes.
// queue: when another job runs, wait for it (status "queued") instead of refusing; it starts by
// itself in click order (the Character step: a pose made while the sheet draws used to be refused).
export async function startJob(projectId: string, key: string, work: (ctx: JobCtx) => Promise<void>, detail?: string, beside: string[] = [], step?: { step: JobStep; cid?: string }, queue = false) {
  // Each run gets its own id, so a late finish (or failure) of a cancelled run never
  // overwrites the run that replaced it under the same key.
  const run = randomUUID();
  const first = step ? await getProject(projectId) : undefined;
  const planned = step && first ? await startRecord(first, step.step, step.cid) : undefined;
  const blocked = planned?.missing.length ? `Blocked, missing: ${planned.missing.join(", ")}` : undefined;
  let waits = false;
  await updateProject(projectId, (p) => {
    sweep(p);
    if (p.jobs[key]?.status === "running") throw new Error(`${key} is already running`);
    if (p.jobs[key]?.status === "queued") throw new Error("That is already waiting its turn.");
    const shared = SHARED[key];
    if (shared?.keys.some((k) => p.jobs[k]?.status === "running")) throw new Error(shared.busy);
    // One GPU job at a time: a second Generate used to start while the first was still on Comfy.
    // A queued job waits behind the running one and any already waiting.
    const other = Object.entries(p.jobs).find(([k, j]) => k !== key && !beside.includes(k) && (j.status === "running" || (queue && j.status === "queued")));
    if (other && !queue) throw new Error("A generation is already running; wait for it or cancel it first.");
    waits = !!other && !blocked;
    const record = planned ? { record: planned.record } : {};
    p.jobs[key] = blocked
      ? { status: "error", startedAt: new Date().toISOString(), run, error: blocked, ...record }
      : { status: waits ? "queued" : "running", startedAt: new Date().toISOString(), run, boot: BOOT, ...(detail ? { detail } : {}), ...record };
  });
  if (blocked) throw new Error(blocked);
  const mine = (p: Project) => p.jobs[key]?.run === run;
  const track = (comfyId: string) => updateProject(projectId, (p) => void (mine(p) && (p.jobs[key] = { ...p.jobs[key], comfyId })));
  const progress = (detail: string) => updateProject(projectId, (p) => void (mine(p) && (p.jobs[key] = { ...p.jobs[key], detail })));
  const alive = async () => { const p = await getProject(projectId); return !!p && mine(p) && p.jobs[key].status === "running"; };
  const begin = () =>
    void work({ track, alive, progress })
      .then(async () => {
        const now = step ? await getProject(projectId) : undefined;
        const outputs = step && now ? await finishOutputs(now, step.step, step.cid) : undefined;
        await updateProject(projectId, (p) => {
          if (!mine(p) || p.jobs[key].status !== "running") return;
          const job = p.jobs[key];
          p.jobs[key] = { ...job, status: "done", ...(outputs && job.record ? { record: { ...job.record, outputs } } : {}) };
        });
      })
      .catch((err: unknown) =>
        updateProject(projectId, (p) => {
          if (!mine(p) || p.jobs[key].status !== "running") return; // cancelled or replaced: leave it
          p.jobs[key] = { ...p.jobs[key], status: "error", error: err instanceof Error ? err.message : String(err) };
        }),
      )
      .finally(() => void next(projectId).catch(() => {}));
  if (waits) {
    const q = queues.get(projectId) ?? [];
    q.push({ key, run, begin });
    queues.set(projectId, q);
  } else begin();
}

// startJob that waits its turn when another job runs (the Character step's buttons).
export const queueJob = (projectId: string, key: string, work: (ctx: JobCtx) => Promise<void>, detail?: string, beside: string[] = [], step?: { step: JobStep; cid?: string }) =>
  startJob(projectId, key, work, detail, beside, step, true);

export async function cancelJob(projectId: string, key: string) {
  const p = await getProject(projectId);
  const job = p?.jobs[key];
  if (!job || !live(job)) return;
  if (job.status === "queued") {
    const q = queues.get(projectId);
    if (q) queues.set(projectId, q.filter((w) => w.key !== key));
  }
  await updateProject(projectId, (q) => void (q.jobs[key] = { ...q.jobs[key], status: "cancelled" }));
  if (job.comfyId && job.status === "running") await cancelComfyJob(job.comfyId).catch(() => {});
  await next(projectId).catch(() => {});
}
