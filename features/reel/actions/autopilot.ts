"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { allShots, getProject, updateProject, type AutopilotStep, type Project } from "@/lib/store";
import { suggestedKind } from "@/features/shot/state";
import { seedShot } from "@/features/shot/actions/continuity";
import { bestTake } from "../best";

const done = (id: string) => revalidatePath(`/p/${id}/export`);
const ShotId = z.string().regex(/^s\d{1,3}$/);
const Plan = z.object({
  plan: z.array(z.object({ shot: ShotId, include: z.boolean(), action: z.string().trim().max(500), takes: z.number().int().min(1).max(4) })).max(20),
  join: z.enum(["cut", "fade", "dip"]),
});

export async function savePlan(id: string, raw: unknown) {
  const { plan, join } = Plan.parse(raw);
  await updateProject(id, (q) => void (q.autopilot = { steps: [], state: "idle", at: new Date().toISOString(), ...q.autopilot, plan, join }));
}

// The steps for the saved plan: per included shot keyframes, its takes and the pick; then the reel.
export async function startAutopilot(id: string) {
  await updateProject(id, (q) => {
    const a = q.autopilot;
    const shots = a?.plan.filter((s) => s.include) ?? [];
    if (!shots.length) throw new Error("Include at least one shot.");
    const empty = shots.find((s) => s.action.trim().length < 3);
    if (empty) throw new Error(`Say what happens in ${q.shots?.find((s) => s.id === empty.shot)?.name ?? "every shot"}.`);
    const steps: AutopilotStep[] = [];
    for (const s of shots) {
      steps.push({ shot: s.shot, kind: "keys", status: "todo" });
      for (let n = 1; n <= s.takes; n++) steps.push({ shot: s.shot, kind: "take", n, status: "todo" });
      steps.push({ shot: s.shot, kind: "pick", status: "todo" });
    }
    steps.push({ shot: "", kind: "export", status: "todo" });
    q.autopilot = { ...a!, steps, state: "running", at: new Date().toISOString() };
  });
  done(id);
}

// Make all shots, on Film: the plan is every shot with what it says happens and 2 takes each,
// the reel's own joins kept; then the same steps as Make the reel. Returns what the page drives.
export async function makeAllShots(id: string) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  const shots = allShots(p);
  const plan = shots.map((s) => ({ shot: s.id, include: true, action: s.shot?.action ?? "", takes: 2 }));
  await savePlan(id, { plan, join: p.autopilot?.join ?? "fade" });
  await startAutopilot(id);
  revalidatePath(`/p/${id}/shot`);
  const q = (await getProject(id))!;
  return {
    steps: q.autopilot!.steps,
    shots: shots.map((s) => ({ id: s.id, name: s.name, kind: s.shot?.kind ?? suggestedKind({ ...p, ...s } as Project), beats: s.shot?.beats ?? { start: s.shot?.action ?? "" }, expression: s.shot?.expression })),
    order: shots.map((s) => s.id),
    joins: shots.slice(1).map((_, i) => p.reel?.joins[i] ?? "fade"),
  };
}

const Mark = z.object({ step: z.number().int().min(0), status: z.enum(["todo", "running", "done", "error"]), error: z.string().max(500).optional() });

// The page reports each step as it runs it; the last done step finishes the run, an error stops it.
export async function markStep(id: string, raw: unknown) {
  const m = Mark.parse(raw);
  await updateProject(id, (q) => {
    const a = q.autopilot;
    if (!a?.steps[m.step]) throw new Error("No such step.");
    a.steps[m.step] = { ...a.steps[m.step], status: m.status, error: m.error };
    if (m.status === "error") a.state = "error";
    else if (a.steps.every((s) => s.status === "done")) a.state = "done";
    else a.state = "running";
  });
  await seedChained(id, m.step, m.status);
  done(id);
}

// A chained sequence (A_B, B_C, C_D: each shot seeded from the one before) is seeded again as the
// run goes: when a shot's last step is done, the next included shot that continues it starts on
// the last PNG of the take just made. Its keys step waits for that keyframes job.
async function seedChained(id: string, step: number, status: string) {
  const p = await getProject(id);
  const a = p?.autopilot;
  const st = a?.steps[step];
  if (!p || !a || !st || status !== "done" || st.kind === "export" || a.steps[step + 1]?.shot === st.shot) return;
  const plan = a.plan.filter((s) => s.include);
  const next = plan[plan.findIndex((s) => s.shot === st.shot) + 1]?.shot;
  const shot = next && allShots(p).find((s) => s.id === next);
  if (shot && shot.seededFrom?.shot === st.shot) await seedShot(id, next, st.shot);
}

export async function stopAutopilot(id: string) {
  await updateProject(id, (q) => {
    if (q.autopilot) q.autopilot.state = "stopped";
  });
  done(id);
}

// Where a job stands, for the page to wait on.
export async function jobState(id: string, rawKey: unknown) {
  const key = z.enum(["keyframes", "shot", "reel", "stage"]).parse(rawKey);
  const p = await getProject(id);
  const j = p?.jobs[key];
  return { status: j?.status ?? "none", error: j?.error, startedAt: j?.startedAt };
}

// Keep the best take of a shot (it must be the active one): see ../best.ts for the rule.
export async function pickBest(id: string, rawShot: unknown) {
  const shot = ShotId.parse(rawShot);
  await updateProject(id, (q) => {
    if (q.activeShot !== shot) throw new Error("Select the shot first.");
    const takes = q.shot?.takes ?? [];
    if (!takes.length) throw new Error("The shot has no takes.");
    const moving = q.camera?.move !== "static";
    q.shot!.picked = bestTake(takes, moving) ?? undefined;
  });
  done(id);
}

// For the page: every shot's camera move and whether it has keys/takes, to build its captures.
export async function shotMoves(id: string) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  return allShots(p).map((s) => ({ id: s.id, camera: s.camera ?? null }));
}
