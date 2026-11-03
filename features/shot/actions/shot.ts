"use server";

import path from "node:path";
import { access, mkdir, rename, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { focusPhrase, frameCount, keyFrames, momentsOf, placeAt, poses, sees } from "@/lib/camera";
import { characterImage, currentFill, mainInShot, sceneKey, shotAssets } from "@/lib/progress";
import { runWorkflow } from "@/lib/comfy";
import { cancelJob, startJob } from "@/lib/jobs";
import { takeProblem } from "@/lib/job-sheet";
import { allShots, getProject, projectDir, updateProject, type Project, type Take, type TakeScore, type TakeSetup, type TakeGuide, type StageOff } from "@/lib/store";
import { shotPlace } from "@/features/scene/prompt";
import { addKeyGuides, DEFAULT_NEGATIVE, draftFrame, draftLength, END_NEW_POSE_STRENGTH, END_STRENGTH, halveGraph, keyImageNode, middleImageNode, SEEDED_COMPRESSION, shapeShot } from "../graph";
import { asShot, beatsStale, clipCurrent, keysNeeded, keysProblem, subjectOf, suggestedKind } from "../state";
import { addHandleImages, addIngredients, castNames, chainPairs, HANDLE_NODE, resolveHandles, firstAndLastKeys, firstKeyOnly, figureNouns, namedCaptions, sheetOnly, SHEET_FRAMES, SHEET_NODE, sheetPrompt, shortName, slug, whoOf, withSheet, joinParts, videoOf, type PromptParts } from "../ingredients";
import { expressionCell, faceFixable, matchFace } from "../face";
import { renderSheet } from "@/features/turnaround/sheet";
import { PYTHON } from "@/lib/python";
import { paintKeys, repaintKeys, saveKeys } from "./keyframes";
import { saveClay } from "./layout";

const abs = (id: string, f: string) => path.join(projectDir(id), f);
const run = promisify(execFile);
const SCORE = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "score_take.py");
const LAST_FRAME = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "last_frame.py");
const REEL = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "reel.py");

// The clay clip squeezed into a draft's `frames` frames: the whole move, played faster.
async function squeezeClip(file: string, length: number, frames: number) {
  const out = file.replace(/\.mp4$/, `-draft${frames}.mp4`);
  await run("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `setpts=PTS*${(frames - 1) / (length - 1)},fps=24`, "-frames:v", String(frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", out]);
  return out;
}

// Five frames of a take side by side (0, 30, 60, 90 and 120, or as far as it goes), to see at a
// glance whether the character stays themselves through it. A take without one is kept as it is.
// The clay clip's first `frames` frames, for a take cut short.
async function trimClip(file: string, frames: number) {
  const out = file.replace(/\.mp4$/, `-${frames}.mp4`);
  await run("ffmpeg", ["-v", "error", "-y", "-i", file, "-frames:v", String(frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", out]);
  return out;
}

async function stripOf(file: string, frames: number): Promise<string | undefined> {
  const out = path.join(path.dirname(file), "strip.jpg");
  const at = [0, 30, 60, 90, 120].filter((f) => f < frames);
  const select = at.map((f) => `eq(n\\,${f})`).join("+");
  try {
    await run("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `select='${select}',scale=192:-1,tile=${at.length}x1`, "-frames:v", "1", out]);
    return out;
  } catch {
    return undefined;
  }
}

// How a take moves and whether things pop in (scripts/score_take.py, a few seconds); a take that
// cannot be scored is kept without one.
async function scoreTake(file: string): Promise<TakeScore | undefined> {
  try {
    const { stdout } = await run(PYTHON, ["-I", SCORE, file], { maxBuffer: 1 << 20 });
    const s = JSON.parse(stdout) as { camera_travel_px: number; popin_frames: number; popin_max: number };
    return { travel: s.camera_travel_px, popins: s.popin_frames, worst: s.popin_max };
  } catch {
    return undefined;
  }
}
// The reel shows the picked takes too.
const done = (id: string) => {
  revalidatePath(`/p/${id}/shot`);
  revalidatePath(`/p/${id}/export`);
};


const FRAMING_WORDS: Record<string, string> = { long: "Wide shot", mid: "Medium shot", close: "Close-up", pov: "First-person shot", free: "Shot", painting: "Shot" };

export type Beats = { start: string; then?: string; end?: string };

// LTX reads one flowing paragraph in the present tense (its prompting guide): the shot and the
// place, who it is and what they do first, what happens as the camera moves, how it ends and how
// the frame ends, then the look. "One continuous take" keeps the move from cutting (04_shot proof 2).
// Who it is about is said by their roster name (characterName, see shotView) with their prompt once,
// then by name alone ("Ari runs", never "the character"); unnamed, by the start of their prompt.
// Said in parts (PromptParts, joined by videoOf): the place, who, what happens, the line and how they
// sound, the look. An expression closes what happens.
function shotParts(p: ShotView, b: Beats, expression?: string): PromptParts {
  // The place in the set's composed words and its style phrase (features/scene/prompt.ts), so a
  // painterly set is never said as a "photograph" nor framed twice.
  const { place, phrase: style } = shotPlace(p.set?.prompt ?? "", p.set?.style || p.character.style || "painterly");
  const m = p.camera;
  const pov = m?.framing === "pov";
  const clean = (x?: string) => x?.trim().replace(/[.\s]+$/, "");
  const locked = p.shot?.lockedCamera?.sentence; // a take's camera line, kept: only the action changes
  const about = clean(p.character.prompt) ?? "";
  const name = p.characterName;
  const who = name ?? shortName(about);
  const first = name && about && !about.toLowerCase().startsWith(name.toLowerCase()) ? `${name}, ${about},` : about || who;
  const said = (x: string[]) => x.filter(Boolean).join(" ");
  const still = (x: string) => (p.guided ? noCamera(x) : x);
  return {
    place: (locked && still(locked)) || `${FRAMING_WORDS[m?.framing ?? "painting"]}${place ? ` of ${clean(place)}` : ""}.`,
    who: pov ? `Seen through the eyes of ${first.replace(/,$/, "")}, who` : capital(first),
    action: still(said([
      `${clean(b.start)}.`,
      cast(p) ? `Also in the scene: ${cast(p)}.` : "",
      m?.walk ? "They walk steadily across the ground." : "",
      poseOf(p, m?.pose) ? `They ${poseOf(p, m?.pose)}.` : "",
      m?.poseThen ? `Halfway through, they ${poseOf(p, m.poseThen) ?? "return to how they stood at first"}.` : "",
      clean(b.then) ? `${capital(who)} ${clean(b.then)}.` : "",
      clean(b.end) ? `A moment later, ${who} ${clean(b.end)}.` : "",
      keysPhrase(p),
      expression ? `Their expression: ${expression}.` : "",
    ])),
    line: said([p.says ?? "", voicePhrase(p)]),
    style: said([`One continuous take with no cuts, ${style}, consistent art style.`, focusPhrase(m)]),
  };
}
// The prompt of a take whose keyframes or clay clip carry the move says no move of its own: a
// sentence or clause that moves the camera ("the camera pushes in slowly; they stand", "as the
// camera eases back", "The shot ends closer on them") is left out, from a locked camera line, the
// beats, the keys' captions or the parts as edited.
const CAMERA = /\b(camera|push(es|ing)? in|pull(s|ing)? (back|out|away)|eases? (back|in)|zoom(s|ing)?|dolly|dollies|pan(s|ning)? (left|right|across)|tilt(s|ing)? (up|down)|ends closer|the shot ends)\b/i;
function noCamera(text: string) {
  return text
    .replace(/,?\s*\bas the camera [^,.;]*/gi, "")
    .split(/(?<=[.;!?])\s+/)
    .filter((s) => !CAMERA.test(s))
    .join(" ")
    .replace(/(^|[.;!?]\s+),\s*/g, "$1")
    .replace(/;\s*$/, ".")
    .replace(/(^|[.!?]\s+)([a-z])/g, (_, a: string, c: string) => a + c.toUpperCase())
    .trim();
}
const shotPrompt = (p: ShotView, b: Beats, expression?: string) => videoOf(shotParts(p, b, expression));
// How they act and sound, said once per take; the look is left to the pictures, not repeated in words.
function voicePhrase(p: Project) {
  const say = (x?: string) => x?.trim().replace(/[.\s]+$/, "");
  const manner = say(p.manner);
  const voice = say(p.voice);
  return [manner ? `Their manner: ${manner}.` : "", voice ? `Their voice: ${voice}.` : "", "Their appearance comes from the reference pictures."].filter(Boolean).join(" ");
}
// The cast members and objects (props) the shot's keys can see, by name and description. One out
// of frame is left unsaid: named, LTX paints it in between the keys and it fades out at the next one.
const cast = (p: Project) => {
  const cam = currentFill(p)?.camera;
  const m = p.camera;
  const st = p.stage;
  const path = cam && m && st?.at ? poses(cam, { at: st.at, height: st.height, turn: st.turn }, m, p.sceneAssets ?? []) : null;
  const keys = path && m ? keyFrames(m).map((f) => path[f]) : [];
  return (p.sceneAssets ?? [])
    .filter((a) => a.at && keys.some((k) => sees(k, [a.at![0], a.at![1] + a.height * 0.6, a.at![2]], cam!.fov, 768 / 448)))
    .map((a) => {
      const member = a.kind === "character" ? p.cast?.find((m) => m.id === a.cid) : undefined;
      const name = member?.name ?? a.name;
      const about = member?.character.prompt ?? a.prompt;
      return about && !about.toLowerCase().startsWith(name.toLowerCase()) ? `${name}, ${about}` : (about ?? name);
    })
    .join("; ");
};
// A caption that names no one (Florence-2 sometimes sees only the place: "a forest scene, fallen
// leaves") would tell the take there is nobody there, so only those that name a figure are kept.
const FIGURE = /\b(man|woman|boy|girl|person|people|child|kid|figure|character|creature|monster|animal|beast|he|she)\b/i;
function namesSomeone(p: Project, caption: string) {
  // The character's own noun: the last word before what they have or wear ("troll", "fox", "keeper").
  const noun = shortName(p.character.prompt ?? "").split(/\s+/).at(-1);
  return FIGURE.test(caption) || (!!noun && new RegExp(`\\b${noun}`, "i").test(caption)) || (!!p.characterName && caption.toLowerCase().includes(p.characterName.toLowerCase()));
}
// A caption that still says a figure no one in the shot is ("an orc standing", left as said with two
// characters on the stage) would paint them in: it is left out.
function onlyCast(p: Project, caption: string) {
  const said = [p.character.prompt, p.characterName, ...(p.sceneAssets ?? []).flatMap((a) => [a.name, a.prompt, p.cast?.find((m) => m.id === a.cid)?.character.prompt])].join(" ").toLowerCase();
  return figureNouns(caption).every((w) => new RegExp(`\\b${w.replace(/s$/, "")}`).test(said));
}
// What the keys show, in order (Florence-2 captions, or the user's edits of them): the frame the take
// starts on, passes through and ends on. Keys without a caption are skipped.
// A caption that names someone switched off (Florence-2 reads "a fox standing" off a key painted
// before the fox left) is dropped as Florence said it, before namedCaptions can rename the fox.
function keysPhrase(p: ShotView) {
  const raw = p.keyframes?.captions ?? [];
  const c = namedCaptions(p).map((x, i) => (namesOff(p, raw[i]) ? undefined : x?.trim().replace(/[.\s]+$/, ""))).filter((x) => x && namesSomeone(p, x) && onlyCast(p, x)) as string[];
  if (!c.length) return "";
  const lower = (x: string) => (/^(a|an|the) /i.test(x) ? x.charAt(0).toLowerCase() + x.slice(1) : x); // a name keeps its capital
  if (c.length === 1) return `At the start, ${lower(c[0])}.`;
  const middle = c.slice(1, -1).map((x) => ` Then, ${lower(x)}.`).join("");
  return `At the start, ${lower(c[0])}.${middle} By the end, ${lower(c.at(-1)!)}.`;
}
// The names and nouns of who the shot switched off, from the raw project (asShot forgets them);
// one also said of who is on (two foxes, one off) is not one of them.
function offWords(raw: Project) {
  const noun = (prompt?: string) => shortName(prompt ?? "").split(/\s+/).at(-1);
  const names = castNames(raw);
  return (raw.shot?.off ?? []).flatMap((id) => {
    if (id === "main") return [names.get("main"), raw.characterName, noun(raw.character.prompt)];
    const a = raw.sceneAssets?.find((x) => x.id === id);
    return [names.get(id), a?.name, noun(raw.cast?.find((m) => m.id === a?.cid)?.character.prompt ?? a?.prompt)];
  }).map((w) => w?.trim().toLowerCase()).filter((w): w is string => !!w && w.length > 2 && w !== "character");
}
const word = (w: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`, "i");
const namesOff = (p: ShotView, caption?: string | null) => !!caption && !!p.off?.some((w) => word(w).test(caption));
// The project as a shot's prompts see it (asShot), with who it is about named as the roster names
// them: the subject's (a cast member's name, an object's), else the main character's once renamed;
// and the subject cast member's manner and voice. A line (Shot.line) is said by its speaker, who is
// the subject of the take (with the main character out, the one the line names); their manner and
// voice are the ones said. A speaker no longer in the shot hands the line to the subject (as the
// shot row's Says select shows it).
// off: offWords, for keysPhrase. guided: a Camera take, whose keyframes or clay clip carry the move
// (noCamera).
type ShotView = Project & { says?: string; off?: string[]; guided?: boolean };
function shotView(raw: Project): ShotView {
  const line = raw.shot?.line;
  const on = (who: string) => (who === "main" ? mainInShot(raw) : shotAssets(raw).some((a) => a.id === who && a.at));
  const p = line && line.who !== "main" && on(line.who) && !mainInShot(raw) ? { ...raw, shot: { ...raw.shot!, subject: line.who } } : raw;
  const s = subjectOf(p);
  const member = s?.kind === "character" && s.cid ? p.cast?.find((m) => m.id === s.cid) : undefined;
  const name = (s ? (member?.name ?? s.name) : p.characterName)?.trim() || undefined;
  const view: ShotView = { ...asShot(p), characterName: name, manner: (member ?? p).manner, voice: (member ?? p).voice, guided: (p.shot?.kind ?? suggestedKind(p)) === "camera", off: offWords(raw).filter((w) => !word(w).test(`${name ?? ""} ${asShot(p).character.prompt ?? ""}`)) };
  const text = line?.text.trim().replace(/^["“]+|["”]+$/g, "");
  if (!line || !text) return view;
  const who = on(line.who) ? line.who : (s?.id ?? "main");
  const speaker = who === "main" ? undefined : p.sceneAssets?.find((a) => a.id === who);
  const voiced = speaker ? (speaker.kind === "character" && speaker.cid ? p.cast?.find((m) => m.id === speaker.cid) : undefined) : p;
  const said = castNames(p).get(who) ?? name ?? "The character";
  return { ...view, manner: voiced?.manner, voice: voiced?.voice, says: `${capital(said)} says: "${/[.!?…]$/.test(text) ? text : `${text}.`}"` };
}
const poseOf = (p: Project, id?: string) => p.poses?.find((x) => x.id === id)?.prompt;
const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

// The negative defaults to DEFAULT_NEGATIVE: the distilled graph runs at CFG 1, where a negative
// prompt has no effect (04_shot ACCEPT proof 3: take D = take B frame for frame), but it is shown
// and can be edited with the other parts.
const Beat = z.string().trim().max(300);
// The parts edited in What the model is told, for the next take only: each replaces the built one.
const Part = z.string().trim().max(4000);
const Parts = z.object({ sheet: Part, place: Part, who: Part, action: Part, line: Part, style: Part, negative: Part }).partial();
const Input = z
  .object({ parts: Parts.optional(), action: z.string().trim().max(500).optional(), beats: z.object({ start: Beat, then: Beat.optional(), end: Beat.optional() }).optional(), tries: z.number().int().min(1).max(4).optional(), expression: z.string().trim().max(60).optional(), fromKey: z.boolean().optional(), toKey: z.boolean().optional(), seed: z.number().int().min(0).max(2 ** 31).optional(), keysOnly: z.boolean().optional(), draft: z.boolean().optional() })
  .transform((x) => {
    const beats: Beats = x.beats ?? { start: x.action ?? "" };
    return { parts: x.parts ?? {}, beats, action: [beats.start, beats.then, beats.end].map((s) => s?.trim()).filter(Boolean).join(", then "), tries: x.tries ?? 1, expression: x.expression || undefined, fromKey: x.fromKey ?? true, toKey: x.toKey ?? false, seed: x.seed, keysOnly: x.keysOnly ?? false, draft: x.draft ?? false };
  })
  .refine((x) => x.beats.start.length >= 3, "Say what happens first, in a few words.");


// Every shot's saved beats (the active shot's or its stash), for Autopilot to show and shoot with.
export async function shotBeats(id: string) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  return Object.fromEntries(allShots(p).map((s) => [s.id, s.shot?.beats ?? (s.shot?.action ? { start: s.shot.action } : null)]));
}

// The beats, saved as they are typed: the keyframes paint the later ones (actions/keyframes.ts
// beatOf), so they have to be on the shot before the keys are made, not only when a take is shot.
const BeatSet = z.object({ start: Beat, then: Beat.optional(), end: Beat.optional() });
export async function saveBeats(id: string, raw: unknown) {
  const beats = BeatSet.parse(raw);
  if (!(await getProject(id))) throw new Error("Project not found.");
  const action = [beats.start, beats.then, beats.end].map((s) => s?.trim()).filter(Boolean).join(", then ");
  await updateProject(id, (q) => void (q.shot = { negative: DEFAULT_NEGATIVE, takes: [], ...q.shot, beats, action }));
}

// Takes of the shot: LTX-2.5 distilled guided by every keyframe (ends 0.7, middle 0.5), with
// audio, about 1.5 to 2 minutes each on the 4080 for 97 to 121 frames. With tries > 1 it shoots
// that many (a new seed each), every one kept: you choose in your own editor.
// A character take (kind "character"): the sheet's cells said one plain sentence each, then the shot.
// The shot's own sheet when it drew one (an expression, a pose, props), else the character's.
function sheetFor(p: Project) {
  const sheet = p.sheet;
  if (!sheet?.drawn || !sheet.rows) throw new Error("Make the character's sheet first (Character, Turnaround).");
  const image = characterImage(p);
  if (sheet.source && image && sheet.source !== image) throw new Error("The character changed: Looks good on Character paints a new sheet, then recut on Scene.");
  const own = p.shot?.sheet;
  const who = p.characterName ? { name: p.characterName, description: p.character.prompt } : whoOf(p.character.prompt ?? "");
  // Numbered as the sheet drew them: the painted ones only (make_sheet.py's item1, item2...).
  const items = sheet.cells.filter((c) => c.kind === "item" && c.image).map((c) => c.label);
  const props = (own?.props ?? []).map((aid) => p.sceneAssets?.find((a) => a.id === aid)).filter(Boolean).map((a) => ({ name: a!.name, description: a!.prompt, kind: a!.kind }));
  return { file: own?.drawn ?? sheet.drawn, sheet: sheetPrompt(own?.rows ?? sheet.rows, who, props, shotPlace(p.set?.prompt ?? "", p.set?.style || p.character.style || "painterly").place, items) };
}

// The shot's own sheet, drawn when it is not the one a Character take wants: the pose Key 1 wears
// on the stage, the painted expression the shot chose, and up to two @handled assets as props
// (actions/sheet.ts draws the same by hand). With none of them the character's own sheet does.
const ANGLES = ["front", "threequarter", "side"] as const;
async function ownSheet(id: string, p: Project, beats: Beats) {
  const s = subjectOf(p);
  const cid = s ? (s.kind === "character" && s.cid) || null : "c1";
  const v = asShot(p);
  if (!cid || !v.sheet?.drawn || !p.camera) return;
  const face = expressionCell(v);
  const poseId = placeAt(p.camera, s?.id ?? "main", { at: [0, 0, 0], turn: 0 }, 0).pose;
  const pose = v.poses?.find((x) => x.id === poseId);
  const handles = new Set([beats.start, beats.then, beats.end].flatMap((b) => [...(b ?? "").matchAll(/@([\w-]+)/g)].map((m) => slug(m[1]))));
  const props = (p.sceneAssets ?? []).filter((a) => a.id !== s?.id && handles.has(slug(a.name)) && (a.kind === "character" ? a.cutouts : a.views)).slice(0, 2);
  const choice = { expression: face?.id, pose: pose?.id, props: props.map((a) => a.id) };
  const own = p.shot?.sheet;
  const same = (x?: { expression?: string; pose?: string; props: string[] }) => !!x && x.expression === choice.expression && x.pose === choice.pose && [...x.props].sort().join() === [...choice.props].sort().join();
  if (!choice.expression && !choice.pose && !choice.props.length) {
    if (own) await updateProject(id, (q) => void (q.shot && delete q.shot.sheet));
    return;
  }
  if (own && same(own)) return;
  const r = await renderSheet(id, cid, {
    face: face?.image,
    views: pose ? (["front", "threequarter", "side", "back"] as const).map((x) => pose.views[x]) : undefined,
    props: props.map((a) => {
      const views = (a.kind === "character" ? a.cutouts : a.views)!;
      return ANGLES.map((x) => views[x]).filter(Boolean) as string[];
    }),
    out: `shot/sheet/${Date.now().toString(36)}.png`,
  });
  if (r) await updateProject(id, (q) => void (q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], ...q.shot, sheet: { ...choice, ...r } }));
}

// Key 1's face matched to the shot's painted expression (03_key_face), once per key and expression.
async function keyFace(id: string, p: Project, ctx: { track: (jobId: string) => unknown; alive: () => Promise<boolean>; progress: (d: string) => Promise<unknown> }) {
  const v = asShot(p);
  const face = expressionCell(v);
  const key = p.keyframes?.keys[0];
  if (!face?.image || !key || !faceFixable(v, p)) return;
  if (p.shot?.keyFace?.key === key && p.shot.keyFace.expression === face.id) return;
  await ctx.progress(`Matching Key 1's face to ${face.label}`);
  const out = await matchFace(abs(id, key), abs(id, face.image), path.join(path.dirname(abs(id, key)), `face-${Date.now().toString(36)}`), ctx.track, face.label);
  if (!out || !(await ctx.alive())) return;
  const file = path.relative(projectDir(id), out);
  await updateProject(id, (q) => {
    if (q.keyframes?.keys[0] !== key || !q.shot) return;
    q.keyframes.keys[0] = file;
    q.shot.keyFace = { key: file, expression: face.id };
  });
}

// The Generated video line a Character take will send for these beats and expression.
export async function videoLine(id: string, rawBeats: unknown, rawExpression?: unknown) {
  const beats = BeatSet.parse(rawBeats);
  const expression = z.string().trim().max(60).optional().parse(rawExpression) || undefined;
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  return shotPrompt(shotView(p), beats, expression);
}

// What the next take tells the model, part by part, for these beats, expression and line (said as
// typed, before they are saved): the sheet for a Character take, the paragraph, the negative.
// A shot without its sheet yet shows no sheet part (Shoot says what is missing).
const PartsAsk = z.object({ beats: BeatSet, expression: z.string().trim().max(60).optional(), says: z.object({ who: z.string().max(80), text: z.string().trim().max(300) }).optional(), kind: z.enum(["camera", "character"]) });
export async function promptParts(id: string, raw: unknown): Promise<PromptParts> {
  const ask = PartsAsk.parse(raw);
  const saved = await getProject(id);
  if (!saved) throw new Error("Project not found.");
  const p: Project = ask.says && saved.shot ? { ...saved, shot: { ...saved.shot, line: ask.says.text ? ask.says : undefined } } : saved;
  const v = { ...shotView(p), guided: ask.kind === "camera" };
  const beats = { start: resolveHandles(ask.beats.start, p.sceneAssets ?? []).text, then: ask.beats.then && resolveHandles(ask.beats.then, p.sceneAssets ?? []).text, end: ask.beats.end && resolveHandles(ask.beats.end, p.sceneAssets ?? []).text };
  let sheet: string | undefined;
  if (ask.kind === "character") {
    try {
      sheet = sheetFor(v).sheet;
    } catch {}
  }
  return { ...(sheet && { sheet }), ...shotParts(v, beats, ask.expression || undefined), negative: DEFAULT_NEGATIVE };
}

export async function renderTake(id: string, raw: unknown) {
  await shot(id, Input.parse(raw), false);
}

// One Shoot: the browser's captures of today's stale keys and of the move's clay clip are saved
// (the keys painted and the clip joined, each as its own job), then one shot job waits for them,
// shoots up to `tries` takes and picks the steadiest. The browser draws only what is stale.
export async function oneShot(id: string, form: FormData, raw: unknown) {
  const input = Input.parse(raw);
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  if (!p.camera) throw new Error("Choose a camera move first.");
  if (p.jobs.shot?.status === "running") throw new Error("A take is still being shot; wait for it or cancel it first.");
  // The expression first, so the keys painted for this shoot match their faces to it (face.ts).
  await updateProject(id, (q) => void (q.shot = { negative: DEFAULT_NEGATIVE, takes: [], ...q.shot, beats: input.beats, action: input.action, expression: input.expression }));
  // Only the keys this take reads are painted (keysNeeded, decision 0016); the rest keep their capture.
  const clay = form.has("f0") && (p.shot?.kind ?? suggestedKind(p)) === "camera";
  if (form.has("key0")) await saveKeys(id, form, p.keyframes?.note ?? "", true, keysNeeded(p, { fromKey: input.fromKey, toKey: input.toKey, clay, n: keyFrames(p.camera).length }));
  // A character take is guided by the sheet and Key 1: no clay clip is joined for it.
  if (clay) await saveClay(id, form);
  const q = form.has("key0") ? null : await getProject(id);
  if (q && beatsStale(q) && ((q.shot?.kind ?? suggestedKind(q)) === "camera" || input.fromKey)) await repaintKeys(id);
  // A key the take reads that is still only a capture (swapped in, or never painted) is painted now.
  const r = q && (await getProject(id));
  if (r?.keyframes && r.jobs.keyframes?.status !== "running" && ((r.shot?.kind ?? suggestedKind(r)) === "camera" || input.fromKey)) {
    const missing = keysNeeded(r, { fromKey: input.fromKey, toKey: input.toKey, clay }).filter((i) => r.keyframes!.raw[i] && !r.keyframes!.keys[i]);
    if (missing.length) await paintKeys(id, missing);
  }
  // Stop after the keyframes: they are painted (as their own job) for you to check before shooting.
  if (input.keysOnly) return done(id);
  await shot(id, input, true);
}

// Waits for the keys and the clay clip being made for this shoot; a key that failed ends it.
async function settled(id: string, ctx: { alive: () => Promise<boolean>; progress: (d: string) => Promise<unknown> }) {
  for (;;) {
    const p = await getProject(id);
    if (!p || !(await ctx.alive())) return false;
    const j = p.jobs;
    if (j.keyframes?.status === "error") throw new Error(`Keyframes failed: ${j.keyframes.error}`);
    if (j.keyframes?.status === "cancelled") throw new Error("The keyframes were cancelled.");
    const busy = [j.keyframes, j.layout].find((x) => x?.status === "running");
    if (!busy) return true;
    await ctx.progress(busy.detail ?? "Painting the keyframes");
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function shot(id: string, input: ReturnType<typeof Input.parse>, wait: boolean) {
  const { beats: rawBeats, action, tries, expression, fromKey } = input;
  // toKey: a Character take from Key 1 to the last key (A -> B), both held beside the sheet.
  const negative = input.parts.negative || DEFAULT_NEGATIVE;
  const first = await getProject(id);
  if (!first) throw new Error("Project not found.");
  if (!first.camera) throw new Error("Choose a camera move first.");
  // Keys guide every take but a character take from the sheet alone; the ones it reads must be today's.
  const need = (q: Project) => keysNeeded(q, { fromKey, toKey: input.toKey });
  const problem = keysProblem(first, need(first));
  if (!wait && problem && ((first.shot?.kind ?? suggestedKind(first)) === "camera" || fromKey)) throw new Error(problem);
  await updateProject(id, (q) => void (q.shot = { takes: [], ...q.shot, action, beats: rawBeats, negative, expression }));
  await startJob(id, "shot", async (ctx) => {
  if (wait && !(await settled(id, ctx))) return;
  // A Character take draws its own sheet and matches Key 1's face to the chosen expression first.
  const before = await getProject(id);
  if (before?.camera && (before.shot?.kind ?? suggestedKind(before)) === "character") {
    await ctx.progress("Drawing the shot's sheet");
    await ownSheet(id, before, rawBeats);
    if (fromKey && !keysProblem(before, need(before))) await keyFace(id, before, ctx);
    if (!(await ctx.alive())) return;
  }
  const p = await getProject(id);
  if (!p?.camera) throw new Error("Choose a camera move first.");
  const k = p.keyframes;
  const kind = p.shot?.kind ?? suggestedKind(p);
  const late = keysProblem(p, need(p));
  if (late && (kind === "camera" || fromKey)) throw new Error(late);
  const lacking = await takeProblem(asShot(p), kind, "c1", kind === "camera" ? need(p) : undefined);
  if (lacking) throw new Error(lacking);
  // Keys cut short end the take on their last frame.
  const length = k?.full !== undefined ? k.frames.at(-1)! + 1 : frameCount(p.camera.seconds);
  const keys = (k?.keys ?? []) as string[];
  const toKey = fromKey && input.toKey && keys.length > 1;
  // A character take is the sheet's trained length, from the sheet alone or from the first key too
  // (only when that key shows the same character: a key painted with someone else wins the face,
  // 05_submit take mvu4qdjl); a camera take follows every key over the move.
  const v = shotView(p);
  // @handles in the beats: their pictures join the take's inputs and the prompt names them.
  const found = new Map<string, { name: string; file: string }>();
  const unknown = new Set<string>();
  const say = (x?: string) => {
    if (!x) return x;
    const r = resolveHandles(x, p.sceneAssets ?? []);
    r.refs.forEach((f) => found.set(f.file, f));
    r.unknown.forEach((u) => unknown.add(u));
    return r.text;
  };
  const beats: Beats = { start: say(rawBeats.start)!, then: say(rawBeats.then), end: say(rawBeats.end) };
  const refs = [...found.values()];
  if (unknown.size) await ctx.progress(`No asset named ${[...unknown].map((u) => `@${u}`).join(", ")}; sent as plain words`);
  // The built parts, with the ones edited in What the model is told in their place.
  const sheet = kind === "character" ? sheetFor(v) : null;
  const parts: PromptParts = { ...(sheet && { sheet: sheet.sheet }), ...shotParts(v, beats, expression), ...Object.fromEntries(Object.entries(input.parts).filter(([k, x]) => k !== "negative" && x)) };
  if (!sheet) delete parts.sheet;
  // A camera take with an up-to-date clay clip runs Layout-to-Render (03_shot_layout): the clip
  // guides every frame and only the first key is painted (the take follows the move and the
  // blocking; 05_submit proof: camera travel 33 px and no pop-ins against 1.2 px and 41 keys-only).
  const clip = !sheet && clipCurrent(p.layout, length, sceneKey(p)) ? p.layout! : null;
  const endKey = !!clip && !!input.toKey && keys.length > 1 && !!keys.at(-1);
  const full = sheet ? SHEET_FRAMES : length;
  // A draft (input.draft) is half the size and about half the frames: the same move, seed and prompt.
  const frames = input.draft ? draftLength(full) : full;
  const cut = clip && (clip.frames > length ? await trimClip(abs(id, clip.clip), length) : abs(id, clip.clip));
  const clipFile = cut && (input.draft ? await squeezeClip(cut, length, frames) : cut);
  const keyAt = (f: number) => (input.draft ? draftFrame(f, length, frames) : f);
  // Lightricks: never "clay", "3D" or "Unreal" in a Layout-to-Render prompt, or the take looks like the clip.
  // A camera take (keys or clip) says no camera move, even in parts edited by hand (the line is said as written).
  if (!sheet) for (const k of ["place", "who", "action", "style"] as const) if (parts[k]) parts[k] = noCamera(parts[k]!);
  const prompt = clip ? joinParts(parts).replace(/\b(clay|3D|Unreal)\b\s*/gi, "") : joinParts(parts);
  const names = castNames(p);
  const setup: TakeSetup = { in: [...names].filter(([i]) => !p.shot?.off?.includes(i) && (i === "main" || p.sceneAssets?.find((a) => a.id === i)?.at)).map(([, n]) => n), subject: subjectOf(p)?.name, expression, beats, kind, move: p.camera.move, seconds: Math.round((length / 24) * 10) / 10 };
  const sheetImages = (file: string): [string, string][] => [...(fromKey ? [["1", abs(id, keys[0])] as [string, string]] : []), ...(toKey ? [["2", abs(id, keys.at(-1)!)] as [string, string]] : []), [SHEET_NODE, abs(id, file)]];
  const ms = momentsOf(p.camera);
  const endStrength = ms.length > 1 && (ms[0].marks.main?.pose ?? "") !== (ms.at(-1)!.marks.main?.pose ?? "") ? END_NEW_POSE_STRENGTH : END_STRENGTH;
    for (let n = 1; n <= tries; n++) {
      if (tries > 1) await ctx.progress(`Making take ${n} of ${tries}`);
      // A take's own seed with new words or a new expression varies only those (Same seed).
      const seed = n === 1 && input.seed !== undefined ? input.seed : Math.floor(Math.random() * 2 ** 31);
      const t0 = performance.now();
      const [video] = await runWorkflow({
        workflow: clip ? "03_shot_layout.api.json" : "03_shot.api.json",
        onSubmit: ctx.track,
        edit: (g) => {
          addHandleImages(g, refs.map((r) => r.name));
          if (clip) {
            g["30"].inputs.length = frames;
            g["33"].inputs.frames_number = frames;
          } else if (!sheet) shapeShot(g, k!.frames.map(keyAt), frames, endStrength);
          else {
            shapeShot(g, [0, frames - 1], frames, endStrength);
            addIngredients(g, frames);
            if (toKey) firstAndLastKeys(g);
            else firstKeyOnly(g);
            if (!fromKey) sheetOnly(g);
          }
          if (input.draft) halveGraph(g);
          // Key 1 is node 5 in both graphs; a chained shot's is the last frame of the shot before.
          if (p.seededFrom && g["5"]?.class_type === "LTXVPreprocess") g["5"].inputs.img_compression = SEEDED_COMPRESSION;
          // End on the last key (decision 0017): the painted last key guides the take's last frame on top of
          // the clay clip, at full strength: at 0.7 the clip won and the last frame missed the key.
          if (endKey) {
            addKeyGuides(g, [frames - 1], frames);
            g[String(Number(keyImageNode(0)) + 3)].inputs.strength = 1;
          }
        },
        set: [["20", "text", prompt], ["21", "text", negative], ["40", "noise_seed", seed]],
        videos: clipFile ? [["401", clipFile]] : undefined,
        images: [...refs.map((r, i) => [HANDLE_NODE(i), abs(id, r.file)] as [string, string]), ...(clip
          ? [["1", abs(id, keys[0])] as [string, string], ...(endKey ? [[keyImageNode(0), abs(id, keys.at(-1)!)] as [string, string]] : [])]
          : sheet
          ? sheetImages(sheet.file)
          : ([["1", abs(id, keys[0])], ["2", abs(id, keys.at(-1)!)], ...keys.slice(1, -1).map((f, i) => [middleImageNode(i), abs(id, f)])] as [string, string][]))],
        output: "55",
        ext: "mp4",
        outDir: abs(id, `shot/takes/${Date.now().toString(36)}`),
        timeoutMs: 20 * 60_000,
      });
      if (!video) throw new Error("LTX made no video.");
      await ctx.progress(`${input.draft ? "Draft" : "Take"} shot in ${Math.round((performance.now() - t0) / 1000)} s`);
      if (!(await ctx.alive())) return;
      await ctx.progress(tries > 1 ? `Checking take ${n}` : "Checking the take");
      const [score, strip] = await Promise.all([scoreTake(video), stripOf(video, frames)]);
      const guide: TakeGuide = clip ? (endKey ? "layout+end" : "layout") : sheet ? (fromKey ? "sheet+key1" : "sheet") : "keys";
      const stageOff: StageOff | undefined = guide !== "sheet" ? undefined : keysProblem(p) ? "keys" : suggestedKind(p) === "camera" ? "moving" : "off";
      await updateProject(id, (q) => {
        const take = { video: path.relative(projectDir(id), video), action, seed, frames, keys: k?.at ?? "", seconds: Math.round((frames - 1) / 24), at: new Date().toISOString(), score, prompt, kind, layout: !!clip, strip: strip && path.relative(projectDir(id), strip), setup, ...(input.draft && { draft: true }), guide, ...(stageOff && { stageOff }) };
        q.shot = { action, negative, ...q.shot, takes: [...(q.shot?.takes ?? []), take] };
      });
    }
  }, tries > 1 ? `Making ${tries} takes` : "Making the take", wait ? ["keyframes", "layout"] : []);
  done(id);
}

// Chained segments: keys (or pose frames) A -> B -> C -> D shot as A_B, B_C, C_D, each a Character
// take held at both ends beside the sheet (firstAndLastKeys). B_C starts on A_B's own last frame (its
// PNG, never its latent), held at full strength, so the seam has nothing to blend; reel.py's chain
// join drops that repeated frame. The segments and chain.mp4 stay in shot/chain/<stamp>/; the chain
// becomes one take. beats: one per segment, the last one for the rest. keys: the key indices; the
// joints not painted yet (only the keys a take reads are, decision 0016) are painted first.
const Chain = z.object({
  keys: z.array(z.number().int().min(0).max(8)).min(2).max(8),
  beats: z.array(BeatSet).min(1).max(7),
  expression: z.string().trim().max(60).optional(),
  seed: z.number().int().min(0).max(2 ** 31).optional(),
});
export async function chainSegments(id: string, raw: unknown) {
  const input = Chain.parse(raw);
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  if (!p.camera) throw new Error("Choose a camera move first.");
  if (p.jobs.shot?.status === "running") throw new Error("A take is still being shot; wait for it or cancel it first.");
  const dir = projectDir(id);
  if (input.keys.some((i) => !p.keyframes?.raw[i])) throw new Error("No such key: make the keyframes first.");
  const missing = await paintKeys(id, input.keys);
  const expression = input.expression || undefined;
  const seed = input.seed ?? Math.floor(Math.random() * 2 ** 31);
  const names = chainPairs(input.keys);
  const beatsAt = (i: number) => input.beats[Math.min(i, input.beats.length - 1)];
  const action = names.map((s, i) => `${s.name}: ${beatsAt(i).start}`).join("; ");
  await startJob(id, "shot", async (ctx) => {
    if (missing.length) {
      await ctx.progress("Painting the joints");
      if (!(await settled(id, ctx))) return;
    }
    const painted = (await getProject(id))?.keyframes?.keys ?? [];
    const keys = input.keys.map((i) => painted[i] && abs(id, painted[i]!));
    if (keys.some((f) => !f)) throw new Error("A joint was not painted; paint it on the key strip and try again.");
    await Promise.all(keys.map((f) => access(f!).catch(() => { throw new Error(`No such key: ${path.relative(dir, f!)}`); })));
    const segments = chainPairs(keys as string[]);
    const before = await getProject(id);
    if (before?.camera) {
      await ctx.progress("Drawing the shot's sheet");
      await ownSheet(id, before, beatsAt(0));
    }
    const q = await getProject(id);
    if (!q?.camera || !(await ctx.alive())) return;
    const v = shotView(q);
    const say = (x?: string) => x && resolveHandles(x, q.sceneAssets ?? []).text;
    const out = abs(id, `shot/chain/${Date.now().toString(36)}`);
    await mkdir(out, { recursive: true });
    const files: string[] = [];
    const prompts: string[] = [];
    let start = keys[0];
    for (const [i, s] of segments.entries()) {
      await ctx.progress(`Making ${s.name} (${i + 1} of ${segments.length})`);
      const b = beatsAt(i);
      const sheet = sheetFor(v);
      const prompt = withSheet(sheet.sheet, shotPrompt(v, { start: say(b.start)!, then: say(b.then), end: say(b.end) }, expression));
      const [made] = await runWorkflow({
        workflow: "03_shot.api.json",
        onSubmit: ctx.track,
        edit: (g) => {
          shapeShot(g, [0, SHEET_FRAMES - 1], SHEET_FRAMES);
          addIngredients(g, SHEET_FRAMES);
          firstAndLastKeys(g, i ? 1 : undefined);
        },
        set: [["20", "text", prompt], ["21", "text", DEFAULT_NEGATIVE], ["40", "noise_seed", seed]],
        images: [["1", start], ["2", s.to], [SHEET_NODE, abs(id, sheet.file)]] as [string, string][],
        output: "55",
        ext: "mp4",
        outDir: path.join(out, s.name),
        timeoutMs: 20 * 60_000,
      });
      if (!made) throw new Error(`LTX made no video for ${s.name}.`);
      if (!(await ctx.alive())) return;
      const file = path.join(out, `${s.name}.mp4`);
      await rename(made, file);
      files.push(file);
      prompts.push(prompt);
      // The next segment starts on this one's last frame, not on the painted key.
      if (i < segments.length - 1) {
        start = path.join(out, `${s.name}-last.png`);
        await run(PYTHON, ["-I", LAST_FRAME, file, start]);
      }
    }
    await ctx.progress("Stitching the segments");
    const video = path.join(out, "chain.mp4");
    await run(PYTHON, ["-I", REEL, video, ...files.flatMap((f, i) => (i ? ["chain", f] : [f]))]);
    const frames = segments.length * (SHEET_FRAMES - 1) + 1;
    const [score, strip] = await Promise.all([scoreTake(video), stripOf(video, frames)]);
    const b0 = beatsAt(0);
    await updateProject(id, (r) => {
      const setup: TakeSetup = { in: [], subject: subjectOf(r)?.name, expression, beats: b0, kind: "character", move: r.camera?.move ?? "", seconds: Math.round((frames / 24) * 10) / 10 };
      const take = { video: path.relative(dir, video), action, seed, frames, keys: segments.map((s) => s.name).join(" "), seconds: Math.round((frames - 1) / 24), at: new Date().toISOString(), score, prompt: prompts.join("\n\n"), kind: "character" as const, strip: strip && path.relative(dir, strip), setup };
      r.shot = { action, negative: DEFAULT_NEGATIVE, ...r.shot, takes: [...(r.shot?.takes ?? []), take] };
    });
  }, `Making ${names.map((s) => s.name).join(", ")}`, missing.length ? ["keyframes"] : []);
  done(id);
}

// Who and what is in this shot: ids switched off ("main": the main character) and, with the main
// character out, the placed asset it is about. Changing it puts the keys out of date.
const InShot = z.object({ off: z.array(z.string().max(40)).max(40), subject: z.string().max(40).optional() });
export async function setInShot(id: string, raw: unknown) {
  const { off, subject } = InShot.parse(raw);
  await updateProject(id, (q) => {
    if (q.jobs.keyframes?.status === "running") throw new Error("The keyframes are being painted; wait for them first.");
    const ids = new Set(["main", ...(q.sceneAssets ?? []).map((a) => a.id)]);
    q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], ...q.shot, off: off.filter((x) => ids.has(x)), subject: subject && ids.has(subject) ? subject : undefined };
  });
  done(id);
}

// What one of them says in the shot: who by shot row id, the words alone; no words clears it.
const Says = z.object({ who: z.string().max(80), text: z.string().trim().max(300) });
export async function saveLine(id: string, raw: unknown) {
  const { who, text } = Says.parse(raw);
  await updateProject(id, (q) => {
    const ids = new Set(["main", ...(q.sceneAssets ?? []).map((a) => a.id)]);
    if (text && !ids.has(who)) throw new Error("Pick who says the line.");
    q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], ...q.shot, line: text ? { who, text } : undefined };
  });
}

// Who can be in the shot by their roster names, for the shot row's cast chips.
// Who and what is left out of the shot as saved, read by the stage capture (shot-keyframes.tsx)
// after a toggle's save: server actions run in order, so it sees the toggle the page may not yet.
export async function savedOff(id: string): Promise<string[]> {
  return (await getProject(id))?.shot?.off ?? [];
}

export async function inShotNames(id: string): Promise<Record<string, string>> {
  const p = await getProject(id);
  return p ? Object.fromEntries(castNames(p)) : {};
}

// An expression said in your own words, kept for every shot.
export async function addExpression(id: string, raw: unknown) {
  const text = z.string().trim().min(2).max(60).parse(raw);
  await updateProject(id, (q) => void (q.expressions = [...new Set([...(q.expressions ?? []), text])].slice(-20)));
  done(id);
}

export async function removeExpression(id: string, raw: unknown) {
  const text = z.string().parse(raw);
  await updateProject(id, (q) => void (q.expressions = (q.expressions ?? []).filter((x) => x !== text)));
  done(id);
}

// What guides the shot's takes: the keyframes along the move, or the character's sheet.
export async function setShotKind(id: string, raw: unknown) {
  const kind = z.enum(["camera", "character"]).parse(raw);
  await updateProject(id, (q) => void (q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], ...q.shot, kind }));
  done(id);
}

// A take let go: its file and strip are removed and it leaves the list.
export async function deleteTake(id: string, raw: unknown) {
  const i = z.number().int().min(0).parse(raw);
  let gone: Take | undefined;
  await updateProject(id, (q) => {
    if (!q.shot?.takes[i]) throw new Error("No such take.");
    [gone] = q.shot.takes.splice(i, 1);
    if (q.shot.picked === i) q.shot.picked = undefined;
    else if (q.shot.picked !== undefined && q.shot.picked > i) q.shot.picked -= 1;
  });
  for (const f of [gone?.video, gone?.strip]) if (f) await rm(path.join(projectDir(id), f), { force: true });
  done(id);
}

export async function pickTake(id: string, raw: unknown) {
  const i = z.number().int().min(0).parse(raw);
  await updateProject(id, (q) => {
    if (!q.shot?.takes[i]) throw new Error("No such take.");
    if (q.shot.takes[i].draft) throw new Error("A draft is not picked: make it full first.");
    q.shot.picked = i;
    q.shot.pickedBy = "you";
  });
  done(id);
}

export async function cancelShot(id: string) {
  await cancelJob(id, "shot");
  done(id);
}
