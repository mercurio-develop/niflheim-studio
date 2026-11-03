"use server";

import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BEAT_NAMES, focusPhrase, keyBeats, keyFrames, momentsOf, placeAt, type BeatName } from "@/lib/camera";
import { runWorkflow } from "@/lib/comfy";
import { startJob } from "@/lib/jobs";
import { mainInShot, sceneKey, shotAssets } from "@/lib/progress";
import { allShots, getProject, projectDir, updateProject, type CharacterPose, type Keyframes, type Project } from "@/lib/store";
import { PYTHON } from "@/lib/python";
import { styleById } from "@/lib/styles";
import { asShot, beatsKey, subjectOf } from "../state";
import { faceFixable, faceOn, faceReference, matchFace } from "../face";
import { nameInCaption, whoOf } from "../ingredients";

// Another character stands on the stage: a caption's creature may be them, so it is left as said.
const runFile = promisify(execFile);
const LAST_FRAME = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "last_frame.py");
const alongside = (p: Project) => (p.sceneAssets ?? []).some((a) => a.kind === "character" && a.at);

const abs = (id: string, f: string) => path.join(projectDir(id), f);
const rel = (id: string, f: string) => path.relative(projectDir(id), f);
const done = (id: string) => {
  revalidatePath(`/p/${id}/scene`);
  revalidatePath(`/p/${id}/shot`);
};
const seed = () => Math.floor(Math.random() * 2 ** 31);

async function load(id: string): Promise<Project> {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  return p;
}

// Today's move, placement and stage, as the camera render keys them; null when not ready.

// Every key is the capture repainted on its own with one strict prompt and one seed: keep
// everything, add nothing, fill the stage's black holes. No character description: naming "a
// lantern keeper" made Qwen add a lantern, and a key that invents things makes the take invent
// them. Matching keys to key 0 collapsed the camera move (04_shot ACCEPT proof 5: method M, camera
// travel 10 px, worst pop-in 5.8, no frame over the line). The note is the one thing that may be added.
// The greybox blocks become what their labels say; an unlabelled one is left to fit the scene.
function blocksPhrase(p: Project) {
  const named = (p.blocks ?? []).map((b) => b.label.trim()).filter(Boolean);
  if (!p.blocks?.length) return "";
  return named.length
    ? `The plain grey shapes are stand-ins: paint each as what it is (${named.join("; ")}), the same size and place, solid, in the scene's style.`
    : "The plain grey shapes are stand-ins: paint each as a fitting object of the same size and place, in the scene's style.";
}

const KEEP = "Keep everything in this picture exactly where it is and add nothing new: no new objects, nothing in the hands that is not already there.";

// Who and what is on the shot, as key 1 shows them: the main character unless they are off, then the
// placed assets not off, the subject first; a character with the pose they wear at that frame. Only
// these are named: naming the fox on a barrel-only shot painted a fox into key 1.
type On = { name: string; pose?: string; character: boolean };
const the = (name: string) => (/^(a|an|the) /i.test(name) ? name.replace(/^(a|an) /i, "the ") : `the ${name}`);
function whoIsOn(p: Project, frame: number): On[] {
  const pose = (who: string, list?: CharacterPose[]) => {
    const id = p.camera ? placeAt(p.camera, who, { at: [0, 0, 0], turn: 0 }, frame).pose : undefined;
    return list?.find((x) => x.id === id)?.label.trim().toLowerCase() || undefined;
  };
  const main: On[] = mainInShot(p) ? [{ name: p.character.prompt ? whoOf(p.character.prompt).name : "the character", pose: pose("main", p.poses), character: true }] : [];
  const lead = subjectOf(p)?.id;
  const assets = shotAssets(p).filter((a) => a.at).sort((a, b) => Number(b.id === lead) - Number(a.id === lead));
  return [
    ...main,
    ...assets.map((a) => {
      const m = a.kind === "character" ? p.cast?.find((c) => c.id === a.cid) : undefined;
      return { name: m?.character.prompt ? whoOf(m.character.prompt).name : the(a.name.trim()), pose: a.kind === "character" ? pose(a.id, m?.poses) : undefined, character: a.kind === "character" };
    }),
  ];
}
const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const named = (on: On[]) => (on.length ? `On this shot: ${and(on.map((o) => (o.pose ? `${o.name} (${o.pose})` : o.name)))}, exactly as in the picture; nobody and nothing else.` : "Nobody is on this shot: add no one.");

// Key 1's names line as the next paint will send it, for the key strip and What happens to show
// before Shot (the raw project: whoIsOn reads who is off).
export async function keyLine(id: string) {
  const p = await load(id);
  return named(whoIsOn(p, p.keyframes?.frames[0] ?? 0));
}

// Each character's finished poses (all four views cut out) with the one key 1 wears, for the Who
// chips' pose thumbs: "main" the main character, else the cast asset's id.
const finished = (list?: CharacterPose[]) => (list ?? []).filter((x) => (["front", "threequarter", "side", "back"] as const).every((v) => x.cutouts[v]));
const posesOf = (p: Project, who: string) => (who === "main" ? p.poses : p.cast?.find((c) => c.id === p.sceneAssets?.find((a) => a.id === who && a.kind === "character")?.cid)?.poses);
export async function keyPoses(id: string) {
  const p = await load(id);
  const who = ["main", ...shotAssets(p).filter((a) => a.kind === "character" && a.at).map((a) => a.id)];
  return Object.fromEntries(
    who.map((w) => [
      w,
      {
        current: (p.camera && placeAt(p.camera, w, { at: [0, 0, 0], turn: 0 }, 0).pose) || "",
        poses: finished(posesOf(p, w)).map((x) => ({ id: x.id, label: x.label, src: x.views.front ?? x.cutouts.front })),
      },
    ]),
  ) as Record<string, { current: string; poses: { id: string; label: string; src?: string }[] }>;
}

// The pose key 1 paints someone in (empty: as designed). A pick, nothing rendered: the paint line
// names it and the next paint draws it. Without moments the main character's is the shot's pose;
// anyone else's (or anyone's with moments) is a mark on the first moment, a frame-0 one added when
// the first is later; the moments come back to the picture (shot-camera.tsx takes them on).
export async function setKeyPose(id: string, rawWho: unknown, rawPose: unknown) {
  const who = z.string().regex(/^(main|[a-z0-9]{1,24})$/).parse(rawWho);
  const pose = z.string().regex(/^[a-z0-9]{0,16}$/).parse(rawPose);
  await updateProject(id, (q) => {
    if (pose && !finished(posesOf(q, who)).some((x) => x.id === pose)) throw new Error("That pose is not finished.");
    if (q.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it first.");
    const m = q.camera;
    if (!m) throw new Error("Choose a camera move first.");
    const ms = momentsOf(m);
    if (!ms.length && who === "main") return void (m.pose = pose || undefined);
    // A frame-0 moment stands the main character still in the shot's pose: a walk or a second-half
    // pose would be lost, so those are posed on a moment by hand (Advanced).
    if (!ms.length && (m.walk || m.poseThen)) throw new Error("This shot walks or changes pose: block a moment under Advanced to pose them.");
    const first = ms[0]?.frame === 0 ? ms[0] : { frame: 0, marks: ms.length ? {} : { main: { pose: m.pose ?? "" } } };
    first.marks = { ...first.marks, [who]: { ...first.marks[who], pose } };
    m.moments = first === ms[0] ? ms : [first, ...ms];
  });
  done(id);
}

// The names first, then KEEP (a later key's beat takes its place, promptFor).
function keyPrompt(p: Project, frame: number, note: string) {
  const style = styleById(p.set?.style || p.character.style).phrase;
  const on = whoIsOn(p, frame);
  return [
    named(on),
    KEEP,
    `Make it one finished frame, ${style}: ${on.length ? `light ${and(on.map((o) => o.name))} to belong in the scene with a soft shadow on the ground, ` : ""}repaint smeared, jagged or broken patches cleanly, and fill any black holes at the edges with the scene around them. Same camera framing.`,
    // Relighting turned a black cat brown with glowing eyes (06_cast stage-cast proof): the light may
    // change, the characters may not.
    on.some((o) => o.character)
      ? "Every character keeps their own colours, markings, fur, skin and clothes exactly as they are; only the light on them changes."
      : "Everything keeps its own colours, markings and materials exactly as they are; only the light on it changes.",
    blocksPhrase(p),
    focusPhrase(p.camera),
    note,
  ]
    .filter(Boolean)
    .join(" ");
}

// A key of an imported greybox video (importClay): a grey 3D layout, not a capture of the painted
// stage, so "keep everything" would keep it grey. It is painted with a reference: Key 1 with the
// set's painting (picture 2), a later key with the painted Key 1 (picture 2), keeping the layout's
// composition, every shape, pose and the camera. The character's front view as picture 3 made Qwen
// paint her large in front of a blank wall instead of the small figure where the layout has her
// (2026-11-02 test); the sheet's face is matched after (matchFace). KEEP stays in, so a beat takes
// its place (promptFor).
function uploadPrompt(p: Project, note: string, refs: { place?: boolean; figure?: boolean; first?: boolean }) {
  const style = styleById(p.set?.style || p.character.style).phrase;
  const on = whoIsOn(p, 0);
  const lead = on.find((o) => o.character);
  return [
    `Repaint picture 1, a grey 3D layout of one film frame, as one finished frame, ${style}. Keep the composition of picture 1 exactly: the camera, the horizon, every shape at its size and place, every pose. Nothing moves, grows or comes nearer.`,
    refs.place ? "Picture 2 shows the place: give the grey floor, walls and blocks its materials, colours and light (the blocks become its furniture and props where they stand)." : "",
    refs.figure && lead ? `The grey figure is ${lead.name}: they look exactly like picture 3 (face, fur or hair, clothes and colours).` : lead ? `The grey figure is ${lead.name}, at the figure's size and place, in its pose.` : "",
    refs.first ? "Picture 2 is the first frame of this same shot, already painted: the place, the people and the light look the same as in picture 2." : "",
    named(on),
    KEEP,
    focusPhrase(p.camera),
    note,
  ]
    .filter(Boolean)
    .join(" ");
}
// The references a key of an imported video is painted with: project paths, in picture order.
const uploadRefs = (p: Project, i: number, first: string | null): string[] =>
  i > 0 ? (first ? [first] : []) : p.set?.image ? [p.set.image] : [];
// Pictures 2, 3… for Qwen-Image-Edit, as withFirst adds picture 2.
const withRefs = (n: number) => (g: Record<string, { class_type: string; inputs: Record<string, unknown> }>) => {
  for (let j = 0; j < n; j++) {
    const [load, scale] = [String(30 + 2 * j), String(31 + 2 * j)];
    g[load] = { class_type: "LoadImage", inputs: { image: "" } };
    g[scale] = { class_type: "FluxKontextImageScale", inputs: { image: [load, 0] } };
    g["17"].inputs[`image${j + 2}`] = [scale, 0];
    g["18"].inputs[`image${j + 2}`] = [scale, 0];
  }
};

const Key = z.instanceof(File).refine((f) => f.type === "image/jpeg" && f.size < 900 * 1024, "Each key must be a JPEG under 900 KB.");
const Note = z.string().trim().max(300);

// The viewer's captures at the key frames, uploaded from the browser; then the ones the take reads
// (rawOnly, keysNeeded; all by default) are refined. The others keep their capture until a chain
// or the key strip's Paint asks for them (paintKeys).
export async function saveKeys(id: string, form: FormData, rawNote: unknown, rawDetail: unknown = true, rawOnly?: unknown) {
  const p = await load(id);
  const key = sceneKey(p);
  if (!key) throw new Error("Place the character and choose a camera move first.");
  const frames = keyFrames(p.camera!);
  const files = frames.map((_, i) => Key.parse(form.get(`key${i}`)));
  const note = Note.parse(rawNote ?? "");
  const detail = z.boolean().parse(rawDetail);
  const only = z.array(z.number().int().min(0).max(frames.length - 1)).optional().parse(rawOnly);
  // Checked before anything is written: a key being painted (or its face fixed) holds the lock,
  // and new raws saved under it would wait for a job that never starts.
  if (p.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it or cancel it first.");
  const dir = abs(id, `shot/keys/${Date.now().toString(36)}`);
  await mkdir(dir, { recursive: true });
  const raw: string[] = [];
  for (const [i, f] of files.entries()) {
    const file = path.join(dir, `raw-${String(frames[i]).padStart(3, "0")}.jpg`);
    await writeFile(file, Buffer.from(await f.arrayBuffer()));
    raw.push(rel(id, file));
  }
  const s = seed();
  await updateProject(id, (q) => void (q.keyframes = { frames, raw, keys: raw.map(() => null), captions: raw.map(() => null), prompt: keyPrompt(q, frames[0], note), note, seed: s, key, at: new Date().toISOString(), detail }));
  const which = only ?? raw.map((_, i) => i);
  if (which.length) await refine(id, which);
  else await updateProject(id, (q) => void notePainted(q)?.());
  done(id);
}

// The keys not painted yet among these, painted now (a chain's joints, or Paint on the key strip).
export async function paintKeys(id: string, rawWhich: unknown) {
  const which = z.array(z.number().int().min(0).max(8)).min(1).parse(rawWhich);
  const p = await load(id);
  const k = p.keyframes;
  if (!k?.raw.length) throw new Error("Make the keyframes first.");
  if (which.some((i) => !k.raw[i])) throw new Error("No such key.");
  const missing = which.filter((i) => !k.keys[i]);
  if (missing.length) await refine(id, missing);
  done(id);
  return missing;
}

// Florence-2-large on the painted key (03_key_caption, about 12 s on Cloud): what is in the frame,
// for the take prompt. It opens with "The image is a digital illustration of" and closes on the
// mood or the background; only the first two sentences about the subject are kept.
async function caption(image: string, outDir: string, track?: (jobId: string) => unknown) {
  const [file] = await runWorkflow({ workflow: "03_key_caption.api.json", onSubmit: track, images: [["1", image]], output: "4", outDir, ext: "txt" });
  const text = (await readFile(file, "utf8"))
    .trim()
    .replace(/^(the|this) (image|picture|frame|scene) (is|shows|depicts)( an? [\w\s,-]*?(illustration|painting|image|render|artwork|drawing) of)? /i, "");
  return text
    .split(/(?<=\.)\s+/)
    .filter((x) => !/\b(overall|mood|atmosphere|background)\b/i.test(x))
    .slice(0, 2)
    .join(" ");
}

// The beat a later key shows: the beats in order over the keys after the first (with four keys:
// first, then, by the end), the first key staying as the stage shows. The stage only stands them in
// place, so without it no key showed the action and neither did the take (the troll never bit the
// tire: 05_submit troll reel); with only the later beats, key 2 jumped from standing to the tire at
// its mouth in 1.3 s and the take cut there (pilot C, 32 and 51 frames popping). The user's own
// key-to-beat map (beatAt) overrides the spread.
function beatOf(p: Project, k: Keyframes, i: number) {
  const b = keyBeats(k.raw.length, p.shot?.beats, k.beatAt)[i];
  return b ? p.shot?.beats?.[b]?.trim() || undefined : undefined;
}

// The keys whose picture no longer shows their beat: painted with other words than they show now.
// Older keys know only the beats all of them were painted with (Keyframes.beats). A key never
// painted (only the keys a take reads are, decision 0016) shows no beat to be stale, unless it is
// being painted now (painting).
function staleKeys(p: Project, painting: number[] = []) {
  const k = p.keyframes;
  if (!k) return [];
  return k.raw.map((_, i) => i).filter((i) => {
    if (!k.keys[i] && !painting.includes(i)) return false;
    const was = k.painted?.[i];
    return was == null ? (k.beats ?? "") !== beatsKey(p) : was !== (beatOf(p, k, i) ?? "");
  });
}
// Each key's painted beat written down (older keys: known when none was stale), before the map or
// the keys change; then Keyframes.beats is today's beats when no key is stale, else "" (beatsStale).
function notePainted(q: Project, which: number[] = []) {
  const k = q.keyframes;
  if (!k) return;
  const stale = new Set(staleKeys(q, which));
  k.painted = k.raw.map((_, i) => k.painted?.[i] ?? (stale.has(i) || (!k.keys[i] && !which.includes(i)) ? null : (beatOf(q, k, i) ?? "")));
  return () => {
    for (const i of which) k.painted![i] = beatOf(q, k, i) ?? "";
    k.beats = staleKeys(q, which).length ? "" : beatsKey(q);
  };
}
// The beat, said of the one it is about (the subject, first on); a thing has no pose, hands or face.
const acting = (lead: On | undefined, beat: string) =>
  lead?.character
    ? `Show the moment ${lead.name} ${beat}: change their pose, hands and expression to show it clearly; things already in the picture may be in their hands or at their mouth. Keep the place, everything else where it is, the camera framing and the light.`
    : `Show the moment ${lead ? `${lead.name} ` : ""}${beat}, clearly. Keep the place, everything else where it is, the camera framing and the light.`;
// p: the project itself, not asShot (whoIsOn reads who is off).
const promptFor = (p: Project, k: Keyframes, i: number) => {
  const beat = beatOf(p, k, i);
  if (!beat) return k.prompt;
  const act = acting(whoIsOn(p, k.frames[0])[0], beat);
  return k.prompt.includes(KEEP) ? k.prompt.replace(KEEP, act) : `${act} ${k.prompt}`;
};

// Later keys see the painted first key as Qwen's picture 2, so every key keeps the same person,
// clothes and light (without it each key invented its own character and the take swapped people).
const sameAsFirst = (on: On[]) => {
  const cast = on.filter((o) => o.character).map((o) => o.name);
  return cast.length
    ? `Picture 2 is the first frame of this same shot: ${and(cast)} must look the same as in picture 2 (face, hair, clothes, build and colours) under the same light. Keep the layout of picture 1.`
    : "Picture 2 is the first frame of this same shot: everything on it must look the same as in picture 2 under the same light. Keep the layout of picture 1.";
};
const withFirst = (g: Record<string, { class_type: string; inputs: Record<string, unknown> }>) => {
  g["30"] = { class_type: "LoadImage", inputs: { image: "" } };
  g["31"] = { class_type: "FluxKontextImageScale", inputs: { image: ["30", 0] } };
  g["17"].inputs.image2 = ["31", 0];
  g["18"].inputs.image2 = ["31", 0];
};

// Repaint the given keys with 01_edit (Qwen-Image-Edit 2511 + Lightning, about 30 s each) as one
// job; every key uses the saved prompt and seed, a re-rolled one a new seed. Key 1 goes first and
// is the reference for the rest (in a continued shot, key 1 is the previous take's last frame).
async function refine(id: string, which: number[], reroll = false) {
  const whole = await load(id);
  const p = asShot(whole);
  const k = p.keyframes;
  if (!k) throw new Error("Make the keyframes first.");
  await startJob(id, "keyframes", async (ctx) => {
    // The keys about to be painted show their beat from now on (as Keyframes.beats did for all keys).
    await updateProject(id, (q) => void (q.keyframes?.raw[0] === k.raw[0] && notePainted(q, which)?.()));
    let first = !which.includes(0) && k.keys[0] ? abs(id, k.keys[0]) : null;
    for (const [n, i] of which.entries()) {
      await ctx.progress(`Painting key ${n + 1} of ${which.length}`);
      const outDir = path.join(path.dirname(abs(id, k.raw[i])), `key-${String(k.frames[i]).padStart(3, "0")}-${Date.now().toString(36)}`);
      const ref = i > 0 ? first : null;
      // A shot that continues another starts on that take's last frame, its face already matched (seedShot).
      const seeded = i === 0 && p.seededFrom ? abs(id, p.seededFrom.frame) : null;
      // A key of an imported video: painted from its references (uploadPrompt), not kept as it is.
      const upload = k.source === "upload" && !seeded;
      const refs = upload ? uploadRefs(whole, i, first && rel(id, first)) : [];
      const prompt = upload
        ? promptFor(whole, { ...k, prompt: uploadPrompt(whole, k.note, i > 0 ? { first: refs.length > 0 } : { place: !!whole.set?.image, figure: refs.length > 1 }) }, i)
        : ref ? `${promptFor(whole, k, i)} ${sameAsFirst(whoIsOn(whole, k.frames[0]))}` : promptFor(whole, k, i);
      let [image] = seeded ? [seeded] : await runWorkflow({
        workflow: "01_edit.api.json",
        onSubmit: ctx.track,
        edit: upload ? (refs.length ? withRefs(refs.length) : undefined) : ref ? withFirst : undefined,
        set: [["17", "prompt", prompt], ["22", "seed", reroll ? seed() : k.seed]],
        images: [["1", abs(id, k.raw[i])], ...(upload ? refs.map((f, j) => [String(30 + 2 * j), abs(id, f)] as [string, string]) : ref ? [["30", ref] as [string, string]] : [])],
        output: "28",
        outDir,
        check: true,
      });
      if (!(await ctx.alive())) return;
      // Only with a character on: a barrel has no face or hands to fix.
      if (k.detail && !seeded && whoIsOn(whole, k.frames[i]).some((o) => o.character)) {
        // Faces and hands: SAM3 finds them by name, Z-Image repaints each crop lightly (faces 0.22,
        // which keeps the expression and the person; hands 0.35, which fixes fingers).
        await ctx.progress(`Fixing faces and hands in key ${n + 1} of ${which.length}`);
        const style = styleById(p.set?.style || p.character.style).phrase;
        // With other characters on the stage every face gets the same prompt, so it names nobody:
        // naming the main character would repaint the others' faces as theirs.
        const who = (p.sceneAssets ?? []).some((a) => a.kind === "character" && a.at) ? "the same face as in the picture, keeping who it is" : `the face of ${p.character.prompt}`;
        [image] = await runWorkflow({
          workflow: "03_key_detail.api.json",
          onSubmit: ctx.track,
          set: [["14", "text", `${who}, clean and well drawn, clear eyes, nose and mouth, ${style}`], ["16", "text", `a well-drawn hand with five fingers, natural pose, ${style}`], ["6", "denoise", 0.22], ["7", "denoise", 0.35], ["6", "seed", k.seed], ["7", "seed", k.seed]],
          images: [["1", image]],
          output: "8",
          outDir: `${outDir}-detail`,
          check: true,
        });
        if (!(await ctx.alive())) return;
      }
      // The face matched to the character's sheet, when there is one and they are alone on the stage.
      if (faceFixable(p, whole) && !seeded) {
        await ctx.progress(`Matching the face in key ${n + 1} of ${which.length} to the sheet`);
        image = (await matchFace(image, abs(id, faceReference(p)!), `${outDir}-face`, ctx.track)) ?? image;
        if (!(await ctx.alive())) return;
      }
      await updateProject(id, (q) => {
        if (q.keyframes?.raw[i] === k.raw[i]) q.keyframes.keys[i] = rel(id, image);
      });
      if (i === 0) first = image;
      // A caption that fails leaves the key without one; the take is still made from the context.
      await ctx.progress(`Describing key ${n + 1} of ${which.length}`);
      const said = await caption(image, `${outDir}-caption`, ctx.track).catch(() => null);
      const text = said && !alongside(p) ? nameInCaption(said, p.character.prompt ?? "", (p.sceneAssets ?? []).map((a) => a.name)) : said;
      if (!(await ctx.alive())) return;
      await updateProject(id, (q) => {
        if (q.keyframes?.raw[i] !== k.raw[i]) return;
        q.keyframes.captions ??= q.keyframes.raw.map(() => null);
        q.keyframes.captions[i] = text;
      });
    }
  }, "Painting the keyframes");
}

// A shorter take from the same move: the keys after key i go and the take ends on it (the camera
// covers the move up to there). Full length again marks the keys out of date, so Generate draws them all.
export async function cutKeys(id: string, rawIndex: unknown) {
  const i = z.number().int().min(1).max(8).parse(rawIndex);
  await updateProject(id, (q) => {
    const k = q.keyframes;
    if (!k || i >= k.frames.length - 1) throw new Error("Cut before the last key.");
    if (q.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it first.");
    k.full ??= k.frames.at(-1);
    for (const list of [k.frames, k.raw, k.keys, k.captions ?? [], k.beatAt ?? [], k.painted ?? []]) list.splice(i + 1);
  });
  done(id);
}

export async function uncutKeys(id: string) {
  await updateProject(id, (q) => void (q.keyframes && q.keyframes.full !== undefined && ((q.keyframes.key = ""), (q.keyframes.full = undefined))));
  done(id);
}

// The keys whose beat changed painted again from the same captures, with today's beats (One Shoot,
// when only the beats changed); with none stale, the beats are only noted as painted.
export async function repaintKeys(id: string) {
  const p = await load(id);
  if (!p.keyframes?.raw.length) throw new Error("Make the keyframes first.");
  if (p.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it or cancel it first.");
  const stale = staleKeys(p);
  if (stale.length) await refine(id, stale);
  else await updateProject(id, (q) => void notePainted(q)?.());
  done(id);
}

// Which beat each key shows (null: as staged; key 1 always is). Moving a beat from one key to
// another marks only the keys whose beat changed to be painted again (repaintKeys, One Shoot); their
// new captions carry it into the take prompt.
const KeyBeat = z.enum(BEAT_NAMES as [BeatName, ...BeatName[]]).nullable();
export async function setKeyBeats(id: string, rawMap: unknown) {
  const map = z.array(KeyBeat).min(1).max(9).parse(rawMap);
  await updateProject(id, (q) => {
    const k = q.keyframes;
    if (!k || map.length !== k.raw.length) throw new Error("The keys changed; try again.");
    if (q.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it first.");
    const after = notePainted(q);
    k.beatAt = map.map((b, i) => (i ? b : null));
    after?.();
  });
  done(id);
}

// Swap: Key 1 and the last key trade pictures (painted or not, with their captures and captions);
// the frames and the beats stay where they are, so the take starts on what was its end. Each moved
// picture counts as painted with the beat its new place shows: it is chosen, not out of date.
export async function swapKeys(id: string) {
  await updateProject(id, (q) => {
    const k = q.keyframes;
    if (!k || k.raw.length < 2) throw new Error("There are no two keys to swap.");
    if (q.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it first.");
    notePainted(q);
    const last = k.raw.length - 1;
    for (const list of [k.raw, k.keys, k.captions, k.painted] as unknown[][]) if (list) [list[0], list[last]] = [list[last], list[0]];
    for (const i of [0, last]) if (k.keys[i]) k.painted![i] = beatOf(q, k, i) ?? "";
    k.beats = staleKeys(q).length ? "" : beatsKey(q);
  });
  done(id);
}

// Replace: a key's picture is the user's own (an upload) or the last frame of another shot's
// chosen take (else its newest). The stage capture stays, so the dice can paint the key again
// from it; the new picture counts as painted with its beat, with no caption until it is painted.
const Picture = z.instanceof(File).refine((f) => ["image/png", "image/jpeg", "image/webp"].includes(f.type) && f.size < 10 * 1024 * 1024, "Use a PNG, JPEG or WebP under 10 MB.");
const ShotId = z.string().regex(/^s\d{1,3}$/);
export async function replaceKey(id: string, rawIndex: unknown, form: FormData) {
  const i = z.number().int().min(0).max(8).parse(rawIndex);
  const p = await load(id);
  const k = p.keyframes;
  if (!k?.raw[i]) throw new Error("No such key.");
  if (p.jobs.keyframes?.status === "running") throw new Error("A key is still being painted; wait for it first.");
  const from = form.get("from");
  const stem = path.join(path.dirname(abs(id, k.raw[i])), `key-${String(k.frames[i]).padStart(3, "0")}-replaced-${Date.now().toString(36)}`);
  let file: string;
  if (typeof from === "string" && from) {
    const src = allShots(p).find((s) => s.id === ShotId.parse(from));
    const takes = src?.shot?.takes ?? [];
    if (!src || !takes.length) throw new Error("That shot has no take yet.");
    file = `${stem}.png`;
    await runFile(PYTHON, ["-I", LAST_FRAME, abs(id, takes[src.shot?.picked ?? takes.length - 1].video), file]);
  } else {
    const pic = Picture.parse(form.get("picture"));
    file = `${stem}.${pic.type === "image/jpeg" ? "jpg" : pic.type.slice(6)}`;
    await writeFile(file, Buffer.from(await pic.arrayBuffer()));
  }
  await updateProject(id, (q) => {
    const kk = q.keyframes;
    if (!kk || kk.raw[i] !== k.raw[i]) throw new Error("The keys changed; try again.");
    notePainted(q);
    kk.keys[i] = rel(id, file);
    kk.captions ??= kk.raw.map(() => null);
    kk.captions[i] = null;
    kk.painted![i] = beatOf(q, kk, i) ?? "";
    kk.beats = staleKeys(q).length ? "" : beatsKey(q);
  });
  done(id);
}

// Key 1 of an imported greybox video, painted after importClay set the keys (layout.ts).
export async function paintImportedKey(id: string) {
  const p = await load(id);
  if (p.keyframes?.source !== "upload") throw new Error("Import a video first.");
  await refine(id, [0]);
  done(id);
}

export async function rerollKey(id: string, rawIndex: unknown) {
  const i = z.number().int().min(0).max(8).parse(rawIndex);
  const p = await load(id);
  if (!p.keyframes?.raw[i]) throw new Error("No such key.");
  await refine(id, [i], true);
  done(id);
}

// Whether Fix face has a face to match: a character is on the shot (the key strip hides it otherwise).
export async function keyHasFace(id: string) {
  return faceOn(await load(id));
}

// Match one key's face to the character's sheet again (Fix face), as it is now.
export async function fixKeyFace(id: string, rawIndex: unknown) {
  const i = z.number().int().min(0).max(8).parse(rawIndex);
  const whole = await load(id);
  const p = asShot(whole);
  const key = p.keyframes?.keys[i];
  const ref = faceReference(p);
  if (!key) throw new Error("No such key.");
  if (!faceOn(whole)) throw new Error("Nobody with a face is on this shot.");
  if (!ref) throw new Error("Make the character's sheet first: its front close-up is the face to match.");
  await startJob(id, "keyframes", async (ctx) => {
    await ctx.progress(`Matching the face in key ${i + 1} to the sheet`);
    const out = await matchFace(abs(id, key), abs(id, ref), path.join(path.dirname(abs(id, key)), `face-${Date.now().toString(36)}`), ctx.track);
    if (!out) throw new Error("No face found in this key, or it is too small to repaint.");
    if (!(await ctx.alive())) return;
    await updateProject(id, (q) => {
      if (q.keyframes?.keys[i] === key) q.keyframes.keys[i] = rel(id, out);
    });
  }, `Matching the face in key ${i + 1}`);
  done(id);
}

// The user's own words for what is in a key; an empty one drops it from the take prompt.
export async function saveCaption(id: string, rawIndex: unknown, rawText: unknown) {
  const i = z.number().int().min(0).max(8).parse(rawIndex);
  const text = z.string().trim().max(600).parse(rawText);
  await updateProject(id, (q) => {
    const k = q.keyframes;
    if (!k?.raw[i]) throw new Error("No such key.");
    k.captions ??= k.raw.map(() => null);
    k.captions[i] = text || null;
  });
  done(id);
}
