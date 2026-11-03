"use server";

import path from "node:path";
import { execFile } from "node:child_process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { frameCount } from "@/lib/camera";
import { startJob } from "@/lib/jobs";
import { sceneKey } from "@/lib/progress";
import { runWorkflow } from "@/lib/comfy";
import { clayFrameMax, clipCurrent, keysProblem } from "../state";
import { DEFAULT_NEGATIVE, addKeyGuides, keyImageNode, wordsOnly } from "../graph";
import { getProject, projectDir, updateProject } from "@/lib/store";

// The shot's camera move as a clay clip: every frame drawn in the browser from the stage in the
// grey guide look (features/scene/components/key-capture.tsx, clay), uploaded as JPEGs and joined
// into an MP4 at 24 fps. It is the Layout-to-Render IC-LoRA's control video (Lightricks: "a clay
// viewport or a blocky playblast"), so a camera take follows the move and the blocking frame by frame.

const run = promisify(execFile);
const rel = (id: string, f: string) => path.relative(projectDir(id), f);

export async function saveClay(id: string, form: FormData) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  const key = sceneKey(p);
  if (!key) throw new Error("Place the character and choose a camera move first.");
  const frames = frameCount(p.camera!.seconds);
  const max = clayFrameMax(frames);
  const Frame = z.instanceof(File).refine((f) => f.type === "image/jpeg" && f.size < max, "A clay frame came out too big to send; shorten the move.");
  const files = Array.from({ length: frames }, (_, i) => Frame.parse(form.get(`f${i}`)));
  const dir = path.join(projectDir(id), `shot/clay/${Date.now().toString(36)}`);
  await mkdir(dir, { recursive: true });
  for (const [i, f] of files.entries()) await writeFile(path.join(dir, `${String(i).padStart(3, "0")}.jpg`), Buffer.from(await f.arrayBuffer()));
  // Joined into the MP4 as a job (a few seconds, but never inside the request). It is ffmpeg, not
  // the GPU, so it runs beside the keyframes One Shoot has just started for the same shoot.
  await startJob(id, "layout", async (ctx) => {
    const clip = path.join(dir, "clay.mp4");
    await run("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "24", "-i", path.join(dir, "%03d.jpg"), "-vf", "scale=768:448", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", clip]);
    if (await ctx.alive()) await updateProject(id, (q) => void (q.layout = { clip: rel(id, clip), key, frames, at: new Date().toISOString(), bare: true }));
  }, "Joining the clay clip", ["keyframes"]);
  revalidatePath(`/p/${id}/shot`);
}

// Import video: the user's own greybox playblast (a Blender clay render of a moving mannequin and
// blocks, the camera animated) as the shot's guide instead of the stage capture. Normalized to the
// take's 768x448 at 24 fps and the shot's length (8n+1 frames; a longer video is cut, a shorter one
// refused); its frame 0 becomes Key 1, painted from the set and the character (keyframes.ts
// uploadPrompt) unless key1 brings the user's own, and its last frame the last key.
// Decision 0018 (_mw/decisions/0018-import-greybox-guide.md).
const Video = z.instanceof(File).refine((f) => ["video/mp4", "video/quicktime", "video/webm"].includes(f.type) && f.size > 0 && f.size <= 10_000_000, "Use an MP4, MOV or WebM under 10 MB.");
const Still = z.instanceof(File).refine((f) => ["image/png", "image/jpeg", "image/webp"].includes(f.type) && f.size > 0 && f.size < 10 * 1024 * 1024, "Key 1: use a PNG, JPEG or WebP under 10 MB.");
export async function importClay(id: string, form: FormData) {
  const video = Video.parse(form.get("video"));
  const own = form.get("key1") instanceof File && (form.get("key1") as File).size ? Still.parse(form.get("key1")) : null;
  const p = await getProject(id);
  if (!p?.camera) throw new Error("Choose a camera move first.");
  if (p.jobs.keyframes?.status === "running" || p.jobs.layout?.status === "running" || p.jobs.shot?.status === "running") throw new Error("Wait for the keys, the camera guide or the take being made first.");
  const frames = frameCount(p.camera.seconds);
  const t = Date.now().toString(36);
  const dir = path.join(projectDir(id), `shot/clay/${t}`);
  await mkdir(dir, { recursive: true });
  const src = path.join(dir, `upload.${video.type === "video/quicktime" ? "mov" : video.type.slice(6)}`);
  await writeFile(src, Buffer.from(await video.arrayBuffer()));
  // The take's frame: 24 fps, filled and centre-cropped to 768x448, the shot's length, no sound.
  const clip = path.join(dir, "clay.mp4");
  await run("ffmpeg", ["-loglevel", "error", "-y", "-i", src, "-vf", "fps=24,scale=768:448:force_original_aspect_ratio=increase,crop=768:448", "-frames:v", String(frames), "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", clip]);
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", clip]);
  const got = Number(stdout.trim()) || 0;
  if (got < frames) throw new Error(`The video is ${got} frames at 24 fps; this shot needs ${frames} (${p.camera.seconds} s). Render it longer, or make the shot shorter (Length).`);
  // Every frame as a JPEG, as a capture leaves them (the Camera move card shows the middle one).
  await run("ffmpeg", ["-loglevel", "error", "-y", "-i", clip, "-start_number", "0", "-q:v", "3", path.join(dir, "%03d.jpg")]);
  const keys = path.join(projectDir(id), `shot/keys/${t}`);
  await mkdir(keys, { recursive: true });
  const last = frames - 1;
  const raw = [0, last].map((f) => path.join(keys, `raw-${String(f).padStart(3, "0")}.jpg`));
  await copyFile(path.join(dir, "000.jpg"), raw[0]);
  await copyFile(path.join(dir, `${String(last).padStart(3, "0")}.jpg`), raw[1]);
  const at = new Date().toISOString();
  await updateProject(id, (q) => {
    q.layout = { clip: rel(id, clip), key: "", frames, at, bare: true, source: "upload" };
    q.keyframes = { frames: [0, last], raw: raw.map((f) => rel(id, f)), keys: [null, null], captions: [null, null], prompt: "", note: "", seed: Math.floor(Math.random() * 2 ** 31), key: sceneKey(q) ?? "", at, detail: true, source: "upload" };
    // A guide video is a camera take's: Layout-to-Render.
    if (q.shot) q.shot.kind = "camera";
  });
  // Loaded here: keyframes.ts and this file are both actions.
  const { paintImportedKey, replaceKey } = await import("./keyframes");
  if (own) {
    const f = new FormData();
    f.set("picture", own);
    await replaceKey(id, 0, f);
  } else await paintImportedKey(id);
  revalidatePath(`/p/${id}/shot`);
}

// The layout pair: one sentence shot twice with one seed. The guided take has the keyframes (from
// frame 0 to 96) and the clay clip; the words-only take has no guide at all, the move only in
// the prompt. Both are kept in shot/pairs/<id>/ with pair.json, the basis a later change to the
// stage is judged against. It runs as a job, never inside the request.
const PairInput = z.object({ beats: z.object({ start: z.string().trim().min(3).max(300), then: z.string().trim().max(300).optional(), end: z.string().trim().max(300).optional() }), seed: z.number().int().min(0).max(2 ** 31).optional() });

export async function shotPair(id: string, raw: unknown) {
  const { beats, seed = Math.floor(Math.random() * 2 ** 31) } = PairInput.parse(raw);
  const p = await getProject(id);
  if (!p?.camera) throw new Error("Choose a camera move first.");
  if (p.jobs.shot?.status === "running") throw new Error("A take is still being shot; wait for it or cancel it first.");
  await startJob(id, "shot", async (ctx) => {
    const q = await getProject(id);
    const k = q?.keyframes;
    const clip = q?.layout;
    if (!q || !k || k.frames[0] !== 0 || k.frames.at(-1) !== 96) throw new Error("The pair needs keyframes from frame 0 to 96: paint them first.");
    const late = keysProblem(q);
    if (late) throw new Error(late);
    const length = k.frames.at(-1)! + 1;
    if (!clip || !clipCurrent(clip, length, sceneKey(q), true)) throw new Error("The clay clip is not today's stage at 97 frames: record it again first.");
    // Loaded here: shot.ts imports this file.
    const { videoLine } = await import("./shot");
    const prompt = await videoLine(id, beats);
    const dir = path.join(projectDir(id), `shot/pairs/${Date.now().toString(36)}`);
    const keys = k.keys as string[];
    const abs = (f: string) => path.join(projectDir(id), f);
    const common = { onSubmit: ctx.track, set: [["20", "text", prompt], ["21", "text", DEFAULT_NEGATIVE], ["40", "noise_seed", seed]] as [string, string, unknown][], output: "55", ext: "mp4", timeoutMs: 20 * 60_000 };
    await ctx.progress("Pair 1 of 2: guided by the keys and the clay clip");
    const [guided] = await runWorkflow({
      ...common,
      workflow: "03_shot_layout.api.json",
      edit: (g) => addKeyGuides(g, k.frames, length),
      videos: [["401", abs(clip.clip)]],
      images: [["1", abs(keys[0])], ...keys.map((f, i) => [keyImageNode(i), abs(f)] as [string, string])],
      outDir: path.join(dir, "guided"),
    });
    if (!guided || !(await ctx.alive())) return;
    await ctx.progress("Pair 2 of 2: the move in words, no guides");
    const [words] = await runWorkflow({ ...common, workflow: "03_shot.api.json", edit: (g) => wordsOnly(g, length), outDir: path.join(dir, "words") });
    if (!words || !(await ctx.alive())) return;
    const meta = { sentence: prompt, beats, seed, frames: length, guideFrames: k.frames, move: q.camera!.move, stageKey: clip.key, clay: clip.clip, keys, guided: rel(id, guided), words: rel(id, words), at: new Date().toISOString() };
    await writeFile(path.join(dir, "pair.json"), JSON.stringify(meta, null, 2));
  }, "Making the pair");
  revalidatePath(`/p/${id}/shot`);
}
