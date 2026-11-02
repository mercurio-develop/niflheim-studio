"use server";

import path from "node:path";
import { execFile } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runWorkflow } from "@/lib/comfy";
import { startJob } from "@/lib/jobs";
import { allShots, getProject, projectDir, reelTake, updateProject, type Seam } from "@/lib/store";
import { reelClips } from "../clips";
import { seamPlan } from "../seams";
import { clipVideo } from "../effects";
import { PYTHON } from "@/lib/python";

const run = promisify(execFile);
const SCRIPT = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "reel.py");
const LAST_FRAME = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "last_frame.py");
// What happens in a seam, without camera words: the two end frames carry the framing.
const SEAM_PROMPT = "One continuous moment: the first frame flows into the last in a single smooth motion, the same people, place and light throughout, no cut.";
const done = (id: string) => revalidatePath(`/p/${id}/export`);

const Plan = z.object({ order: z.array(z.string().regex(/^s\d{1,3}$/)).max(40), joins: z.array(z.enum(["cut", "fade", "dip", "seam"])).max(40) });

export async function saveReel(id: string, raw: unknown) {
  const plan = Plan.parse(raw);
  await updateProject(id, (q) => {
    const known = new Set((q.shots ?? []).map((s) => s.id));
    if (plan.order.some((s) => !known.has(s))) throw new Error("A shot in the reel no longer exists.");
    q.reel = { ...q.reel, order: plan.order, joins: plan.joins };
  });
  done(id);
}

// One seam: LTX-2.5 from clip a's last frame to clip b's first (03_seam, 25 frames, 1 s at 24 fps).
async function renderSeam(id: string, a: string, b: string, track: (comfyId: string) => unknown): Promise<Seam> {
  const dir = path.join(projectDir(id), "reel", "seams", Date.now().toString(36));
  await mkdir(dir, { recursive: true });
  const [first, last] = [path.join(dir, "a-last.png"), path.join(dir, "b-first.png")];
  await run(PYTHON, ["-I", LAST_FRAME, path.join(projectDir(id), a), first]);
  await run("ffmpeg", ["-v", "error", "-y", "-i", path.join(projectDir(id), b), "-frames:v", "1", last]);
  const seed = Math.floor(Math.random() * 2 ** 31);
  const [video] = await runWorkflow({
    workflow: "03_seam.api.json",
    onSubmit: track,
    set: [["20", "text", SEAM_PROMPT], ["40", "noise_seed", seed]],
    images: [["1", first], ["2", last]],
    output: "55",
    ext: "mp4",
    outDir: dir,
  });
  return { video: path.relative(projectDir(id), video), a, b, seed, at: new Date().toISOString() };
}

const exists = (file: string) => access(file).then(() => true, () => false);

// One MP4 of the picked takes with their joins (scripts/reel.py: ffmpeg concat, xfade and
// acrossfade at 24 fps), a few seconds of work.
export async function exportReel(id: string) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  // Each picked take as the reel plays it: with its effect, when one is in use. Drafts never play.
  const shots = allShots(p);
  const clips = reelClips(p).filter((c) => reelTake(shots.find((s) => s.id === c.shot)?.shot)).map((c) => ({ ...c, video: clipVideo(id, c.video) }));
  if (!clips.length) throw new Error("Pick a take in at least one shot first.");
  // A join nobody chose is a fade (the reel's one join control, Order; Autopilot keeps it).
  const joins = clips.slice(1).map((_, i) => p.reel?.joins[i] ?? "fade");
  const key = JSON.stringify({ clips: clips.map((c) => c.video), joins });
  const plan = seamPlan(clips, joins, p.reel?.seams);
  await startJob(id, "reel", async (ctx) => {
    // Each seam join: the one made for this pair of clips, else a new one (only beside a changed pick).
    const seams = new Map<number, string>();
    for (const need of plan) {
      const name = `${clips[need.at].shot}-${clips[need.at + 1].shot}`;
      const kept = (await getProject(id))?.reel?.seams?.[need.key];
      if (kept && (await exists(path.join(projectDir(id), kept.video)))) {
        console.log(`[reel ${id}] seam ${name}: reuse ${kept.video}`);
        seams.set(need.at, kept.video);
        continue;
      }
      console.log(`[reel ${id}] seam ${name}: render`);
      await ctx.progress(`Rendering the seam ${name}`);
      const seam = await renderSeam(id, need.a, need.b, ctx.track);
      if (!(await ctx.alive())) return;
      await updateProject(id, (q) => void (q.reel = { order: q.reel?.order ?? [], joins: q.reel?.joins ?? [], ...q.reel, seams: { ...q.reel?.seams, [need.key]: seam } }));
      seams.set(need.at, seam.video);
    }
    const dir = path.join(projectDir(id), "reel", Date.now().toString(36));
    await mkdir(dir, { recursive: true });
    const out = path.join(dir, "reel.mp4");
    const args = [out, path.join(projectDir(id), clips[0].video)];
    // A seam join goes to reel.py as seam:<its mp4>.
    clips.slice(1).forEach((c, i) => args.push(joins[i] === "seam" ? `seam:${path.join(projectDir(id), seams.get(i)!)}` : joins[i], path.join(projectDir(id), c.video)));
    const { stdout } = await run(PYTHON, ["-I", SCRIPT, ...args], { maxBuffer: 1 << 20 });
    if (!(await ctx.alive())) return;
    const { seconds } = JSON.parse(stdout) as { seconds: number };
    await updateProject(id, (q) => void (q.reel = { ...q.reel, order: q.reel?.order ?? [], joins: q.reel?.joins ?? [], export: { video: path.relative(projectDir(id), out), seconds, key, at: new Date().toISOString() } }));
  }, plan.some((n) => n.render) ? `Putting the reel together, ${plan.filter((n) => n.render).length} seam(s) to render` : "Putting the reel together");
  done(id);
}

// Redo one seam: forget the one made for join `at` (between clip at and at + 1), so the next
// Make the reel renders that seam alone with a new seed.
export async function redoSeam(id: string, rawAt: unknown) {
  const at = z.number().int().min(0).max(40).parse(rawAt);
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  const shots = allShots(p);
  const clips = reelClips(p).filter((c) => reelTake(shots.find((s) => s.id === c.shot)?.shot)).map((c) => ({ ...c, video: clipVideo(id, c.video) }));
  const need = seamPlan(clips, clips.slice(1).map((_, i) => p.reel?.joins[i] ?? "fade"), p.reel?.seams).find((n) => n.at === at);
  if (!need) throw new Error("That join is not a seam.");
  await updateProject(id, (q) => {
    if (q.reel?.seams) delete q.reel.seams[need.key];
  });
  done(id);
}

// Each join's seam, by join index (between clip at and at + 1, as exportReel counts them):
// made (its video and seed) or to render on the next export. Joins that are not seams are left out.
export async function seamStates(id: string): Promise<{ at: number; video: string | null; seed: number | null }[]> {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  const shots = allShots(p);
  const clips = reelClips(p).filter((c) => reelTake(shots.find((s) => s.id === c.shot)?.shot)).map((c) => ({ ...c, video: clipVideo(id, c.video) }));
  const plan = seamPlan(clips, clips.slice(1).map((_, i) => p.reel?.joins[i] ?? "fade"), p.reel?.seams);
  return Promise.all(plan.map(async (n) => {
    const s = p.reel?.seams?.[n.key];
    const ok = s && (await exists(path.join(projectDir(id), s.video)));
    return { at: n.at, video: ok ? s.video : null, seed: ok ? s.seed : null };
  }));
}
