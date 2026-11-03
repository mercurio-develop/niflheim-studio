"use server";

import { existsSync } from "node:fs";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DEFAULT_MOVE, MOVES, presetMove, SIZES, sizeMove, type CameraMove, type SizeId, type Subject, type Vec } from "@/lib/camera";
import { currentFill, mainInShot, shotAssets } from "@/lib/progress";
import { reelClips, reelOrder } from "@/features/reel/clips";
import { clipVideo } from "@/features/reel/effects";
import { DEFAULT_NEGATIVE } from "../graph";
import { castNames, slug } from "../ingredients";
import { seedShot } from "./continuity";
import { SHOT_TYPES, sizeOf, suggestedKind } from "../state";
import { allShots, getProject, projectDir, reelTake, seamKey, SHOT_FIELDS, updateProject, type Join, type Project, type ShotData } from "@/lib/store";
import type { ShotState } from "../components/shot-list";

const done = (id: string) => {
  revalidatePath(`/p/${id}/scene`);
  revalidatePath(`/p/${id}/shot`);
};

// A job writes into the active shot when it ends; switching under it would land it in the wrong one.
const JOBS = ["stage", "keyframes", "shot"];
function idle(p: Project) {
  const busy = JOBS.find((k) => p.jobs[k]?.status === "running");
  if (busy) throw new Error("Wait for the running job to finish before changing shots.");
}

// Switching shots moves only SHOT_FIELDS: the stage (painting, mesh, fill), the set and who stands
// where are the episode's, one for every shot; a shot only turns people and props off (shot.off).
type Episode = "stage" | "set" | "blocks" | "sceneAssets" | "character" | "mesh";
const episodeStays: Extract<(typeof SHOT_FIELDS)[number], Episode> extends never ? true : never = true;
void episodeStays;

function park(q: Project) {
  const data = Object.fromEntries(SHOT_FIELDS.map((f) => [f, q[f]])) as ShotData;
  q.stash = { ...q.stash, [q.activeShot!]: data };
}

function load(q: Project, shot: string) {
  const data = q.stash?.[shot] ?? {};
  for (const f of SHOT_FIELDS) (q as Record<string, unknown>)[f] = data[f];
  delete q.stash?.[shot];
  q.activeShot = shot;
}

const ShotId = z.string().regex(/^s\d{1,3}$/);
const Name = z.string().trim().min(1).max(40);

// A size made into the shot's camera (lib/camera.ts sizeMove). Over-the-shoulder needs two on the
// stage: the character speaks (else the first one in the shot) and the next one listens.
function sizeCamera(q: Project, size: SizeId) {
  if (size !== "over-shoulder") return sizeMove(size);
  const main = mainInShot(q) && q.stage?.at ? [{ id: "main", s: { at: q.stage.at, height: q.stage.height, turn: q.stage.turn } }] : [];
  const others = shotAssets(q).filter((a) => a.at && a.kind === "character").map((a) => ({ id: a.id, s: { at: a.at!, height: a.height, turn: a.turn } }));
  const who: { id: string; s: Subject }[] = [...main, ...others];
  return who.length < 2 ? sizeMove(size) : sizeMove(size, { speaker: who[0].id, at: who[0].s, listener: who[1].s });
}

// A new shot, active from now: by its size (SIZES, the row's first question: framing and a gentle
// default move) or, under More, from a preset (SHOT_TYPES: framing, move, the actor's walk, kind and length together)
// or, under More, from a bare camera move. The walk needs the actor on the stage; without them the
// shot gets the camera half and the walk comes when the preset is picked again in Camera.
export async function newShot(id: string, raw: unknown) {
  const key = z.enum([...SIZES.map((x) => x.id), ...SHOT_TYPES.map((t) => t.id), ...MOVES.map((m) => m.id)] as [string, ...string[]]).parse(raw);
  const size = SIZES.find((x) => x.id === key);
  const type = SHOT_TYPES.find((t) => t.id === key);
  const spec = MOVES.find((m) => m.id === (type?.move ?? key))!;
  await updateProject(id, (q) => {
    idle(q);
    park(q);
    const n = Math.max(0, ...(q.shots ?? []).map((s) => Number(s.id.slice(1)))) + 1;
    const shot = `s${n}`;
    q.shots = [...(q.shots ?? []), { id: shot, name: `Shot ${n} · ${size?.label ?? type?.label ?? spec.label}` }];
    load(q, shot);
    if (size) {
      q.camera = sizeCamera(q, size.id);
      q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], kind: suggestedKind(q) };
      return;
    }
    const cam = currentFill(q)?.camera;
    const at = q.stage?.at;
    q.camera = type
      ? cam && at
        ? presetMove(cam, { at, height: q.stage!.height, turn: q.stage!.turn }, type)
        : { ...DEFAULT_MOVE, preset: type.id, framing: type.framing, move: type.move, amount: type.amount, seconds: type.seconds }
      : { ...DEFAULT_MOVE, move: spec.id, amount: spec.value };
    if (type) q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], kind: type.kind };
  });
  done(id);
}

// The active shot's size for the shot row (none for the painting's view, first person or free).
export async function shotSize(id: string) {
  return sizeOf((await getProject(id))?.camera) ?? null;
}

// The shot row's size select: the active shot's camera starts again from that size.
export async function setShotSize(id: string, raw: unknown) {
  const size = z.enum(SIZES.map((x) => x.id) as [SizeId, ...SizeId[]]).parse(raw);
  await updateProject(id, (q) => {
    idle(q);
    q.camera = sizeCamera(q, size);
  });
  done(id);
}

export async function selectShot(id: string, raw: unknown) {
  const shot = ShotId.parse(raw);
  await updateProject(id, (q) => {
    if (q.activeShot === shot) return;
    if (!q.shots?.some((s) => s.id === shot)) throw new Error("No such shot.");
    idle(q);
    park(q);
    load(q, shot);
  });
  done(id);
}

export async function renameShot(id: string, raw: unknown, rawName: unknown) {
  const shot = ShotId.parse(raw);
  const name = Name.parse(rawName);
  await updateProject(id, (q) => void (q.shots = q.shots?.map((s) => (s.id === shot ? { ...s, name } : s))));
  done(id);
}

// Removes a shot and what it made from the list (files stay on disk); the last shot stays.
export async function deleteShot(id: string, raw: unknown) {
  const shot = ShotId.parse(raw);
  await updateProject(id, (q) => {
    if ((q.shots?.length ?? 0) < 2) throw new Error("A scene keeps at least one shot.");
    idle(q);
    if (q.activeShot === shot) {
      const next = q.shots!.find((s) => s.id !== shot)!.id;
      load(q, next);
    } else delete q.stash?.[shot];
    q.shots = q.shots!.filter((s) => s.id !== shot);
    // A shot that continued the removed one starts on its own again.
    if (q.seededFrom?.shot === shot) delete q.seededFrom;
    for (const d of Object.values(q.stash ?? {})) if (d.seededFrom?.shot === shot) delete d.seededFrom;
  });
  done(id);
}

// Chains in the reel's order: a shot seeded from the shot just before it continues that one. Each
// shot in a chain gets its pair, A -> B for the first, B -> C for the next, and so on.
export async function chainLinks(id: string) {
  const p = await getProject(id);
  if (!p) return {};
  const shots = allShots(p);
  const order = reelOrder(p);
  const links: Record<string, string> = {};
  let run = 0;
  for (const [i, sid] of order.entries()) {
    const chained = i > 0 && shots.find((s) => s.id === sid)?.seededFrom?.shot === order[i - 1];
    run = chained ? run + 1 : 0;
    if (chained && run === 1) links[order[i - 1]] = pair(0);
    if (chained) links[sid] = pair(run);
  }
  return links;
}
const pair = (n: number) => `${String.fromCharCode(65 + Math.min(n, 24))} → ${String.fromCharCode(66 + Math.min(n, 24))}`;

// The Chain view (shot-chain.tsx): every shot in the reel's order with what it is made of (its
// beats, pose and @props, key 1, the chosen take), and each link with its boundary frame: the
// chosen take's last frame, which is the next shot's key 1 when that one was chained from it.
export type ChainNode = { id: string; letter: string; name: string; active: boolean; size: SizeId | null; key1: string | null; beats: string[]; pose: string | null; props: string[]; takes: number; chosen: string | null; state: ShotState };
export type ChainLink = { from: string; to: string; frame: string | null; strip: string | null; starts: boolean; join: Join; seam: "ready" | "render" | null };
export async function chainShots(id: string): Promise<{ nodes: ChainNode[]; links: ChainLink[] }> {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  const byId = new Map(allShots(p).map((s) => [s.id, s]));
  const shots = reelOrder(p).map((sid) => byId.get(sid)!);
  const assets = p.sceneAssets ?? [];
  const nodes = shots.map((s, i): ChainNode => {
    const take = reelTake(s.shot);
    const key1 = s.keyframes?.keys[0] ?? s.seededFrom?.frame ?? null;
    const beats = s.shot?.beats ?? { start: s.shot?.action ?? "" };
    const said = [beats.start, beats.then, beats.end].filter((b): b is string => !!b?.trim());
    const handles = said.flatMap((b) => [...b.matchAll(/@([\w-]+)/g)].map((m) => assets.find((a) => slug(a.name) === slug(m[1]))?.name ?? m[1]));
    const sheet = (s.shot?.sheet?.props ?? []).map((a) => assets.find((x) => x.id === a)?.name ?? a);
    const running = s.active && p.jobs.shot?.status === "running";
    return {
      id: s.id, letter: String.fromCharCode(65 + Math.min(i, 25)), name: s.name, active: s.active, size: sizeOf(s.camera) ?? null, key1,
      beats: said.map((b) => b.replace(/@([\w-]+)/g, "$1")), pose: p.poses?.find((x) => x.id === s.shot?.sheet?.pose)?.label ?? null,
      props: [...new Set([...handles, ...sheet])].map((n) => `@${n.toLowerCase().trim().replace(/\s+/g, "-")}`),
      takes: s.shot?.takes.length ?? 0, chosen: take?.strip ?? null,
      state: running ? "running" : take ? "chosen" : s.shot?.takes.length ? "takes" : key1 ? "keys" : "empty",
    };
  });
  const joins = p.reel?.joins ?? [];
  const links = shots.slice(1).map((b, i): ChainLink => {
    const a = shots[i];
    const ta = reelTake(a.shot);
    const tb = reelTake(b.shot);
    const starts = !!ta && b.seededFrom?.shot === a.id && b.seededFrom.take === a.shot!.picked;
    const join = joins[i] ?? "fade"; // as the reel joins them (exportReel)
    return {
      from: a.id, to: b.id, frame: starts ? b.seededFrom!.frame : null, strip: ta?.strip ?? null, starts, join,
      seam: join !== "seam" || !ta || !tb ? null : p.reel?.seams?.[seamKey(ta.video, tb.video)] ? "ready" : "render",
    };
  });
  return { nodes, links };
}

// Play chain: the chosen takes in the reel's order as exportReel joins them (each with its effect in
// use; drafts never play). join: how the clip before runs into this one; starts: this shot was
// chained from that take's last frame (shown once: the player drops this clip's first frame);
// seam: the bridge made for a seam join (null while it is still to render).
export type ChainClip = { shot: string; letter: string; video: string; join: Join | null; starts: boolean; seam: string | null };
export async function chainReel(id: string): Promise<ChainClip[]> {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  const shots = allShots(p);
  const order = reelOrder(p);
  const clips = reelClips(p).flatMap((c) => {
    const s = shots.find((x) => x.id === c.shot);
    return s && reelTake(s.shot) ? [{ ...c, s, video: clipVideo(id, c.video) }] : [];
  });
  return clips.map((c, i): ChainClip => {
    const a = clips[i - 1];
    const join = a ? (p.reel?.joins[i - 1] ?? "fade") : null;
    const made = join === "seam" ? p.reel?.seams?.[seamKey(a.video, c.video)] : undefined;
    return {
      shot: c.shot, letter: String.fromCharCode(65 + Math.min(order.indexOf(c.shot), 25)), video: c.video, join,
      starts: !!a && c.s.seededFrom?.shot === a.shot && c.s.seededFrom.take === a.s.shot!.picked,
      seam: made && existsSync(path.join(projectDir(id), made.video)) ? made.video : null,
    };
  });
}

// + Chain next: a new shot right after the active one, same camera and kind, that starts on the
// last PNG of the active shot's picked take (else its newest): A_B hands B to B_C. Make all shots
// seeds it again from the take it makes (autopilot markStep).
export async function chainNext(id: string) {
  let from = "";
  let shot = "";
  await updateProject(id, (q) => {
    idle(q);
    from = q.activeShot!;
    if (!q.shot?.takes.length) throw new Error("Make a take first: the next shot starts on its last frame.");
    const runs = Object.keys(chainRun(q, from)).length;
    const camera = q.camera && structuredClone(q.camera);
    const kind = q.shot.kind;
    park(q);
    const n = Math.max(0, ...(q.shots ?? []).map((s) => Number(s.id.slice(1)))) + 1;
    shot = `s${n}`;
    const at = q.shots!.findIndex((s) => s.id === from) + 1;
    q.shots = [...q.shots!.slice(0, at), { id: shot, name: `Shot ${n} · ${pair(runs + 1)}` }, ...q.shots!.slice(at)];
    if (q.reel?.order.includes(from)) q.reel.order = q.reel.order.flatMap((s) => (s === from ? [s, shot] : [s]));
    load(q, shot);
    q.camera = camera;
    q.shot = { action: "", negative: DEFAULT_NEGATIVE, takes: [], kind };
  });
  await seedShot(id, shot, from);
  done(id);
}

// Who speaks in a two-person close-up and who answers: the line's speaker (else whom the camera works
// around) and the next one in the shot with a spot. None unless the shot is a close-up or an
// over-the-shoulder with two people in it.
function speakers(q: Project) {
  const size = sizeOf(q.camera);
  if (size !== "close" && size !== "over-shoulder") return null;
  const main = mainInShot(q) && q.stage?.at ? [{ id: "main", s: { at: q.stage.at, height: q.stage.height, turn: q.stage.turn } as Subject }] : [];
  const others = shotAssets(q).filter((a) => a.at && a.kind === "character").map((a) => ({ id: a.id, s: { at: a.at!, height: a.height, turn: a.turn } as Subject }));
  const who = [...main, ...others];
  const line = q.shot?.line?.who;
  const now = who.find((w) => w.id === line) ?? who.find((w) => w.id === (q.camera?.subject ?? "main")) ?? who[0];
  const next = who.find((w) => w.id !== now?.id);
  return now && next ? { size, now, next } : null;
}

// The name of the one the active shot's Reverse would turn to (null: no reverse for this shot).
export async function reverseOf(id: string) {
  const p = await getProject(id);
  const s = p && speakers(p);
  return s ? (castNames(p).get(s.next.id) ?? null) : null;
}

// Reverse: a copy of the active close-up right after it, on the other one speaking. The camera works
// around them instead (Around mirrored); over-the-shoulder stands behind the first speaker now, and
// a free camera's spots are mirrored across the line between the two, so it stays on the same side.
export async function reverseShot(id: string) {
  await updateProject(id, (q) => {
    idle(q);
    const pair = speakers(q);
    if (!pair) throw new Error("Reverse needs a close-up with two people in it.");
    const { size, now, next } = pair;
    const from = q.activeShot!;
    const shot = q.shot;
    let camera: CameraMove = { ...structuredClone(q.camera!), subject: next.id === "main" ? undefined : next.id, moments: undefined };
    if (size === "over-shoulder") camera = { ...sizeMove(size, { speaker: next.id, at: next.s, listener: now.s }), seconds: camera.seconds };
    else {
      const flip = mirror(now.s.at, next.s.at);
      if (camera.from) camera.from = flip(camera.from);
      if (camera.to) camera.to = flip(camera.to);
    }
    park(q);
    const n = Math.max(0, ...(q.shots ?? []).map((s) => Number(s.id.slice(1)))) + 1;
    const sid = `s${n}`;
    const name = castNames(q).get(next.id);
    const at = q.shots!.findIndex((s) => s.id === from) + 1;
    q.shots = [...q.shots!.slice(0, at), { id: sid, name: `Shot ${n} · Reverse${name ? ` on ${name}` : ""}`.slice(0, 40) }, ...q.shots!.slice(at)];
    load(q, sid);
    q.camera = camera;
    q.shot = { action: "", negative: shot?.negative ?? DEFAULT_NEGATIVE, takes: [], kind: shot?.kind, off: shot?.off, subject: next.id === "main" ? shot?.subject : next.id, line: { who: next.id, text: "" } };
  });
  done(id);
}

// Mirrors a point across the line halfway between a and b, square to the one joining them (on the floor).
function mirror(a: Vec, b: Vec) {
  const d = [b[0] - a[0], b[2] - a[2]];
  const l = Math.hypot(d[0], d[1]) || 1;
  const u = [d[0] / l, d[1] / l];
  const m = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
  return (v: Vec): Vec => {
    const k = 2 * ((v[0] - m[0]) * u[0] + (v[2] - m[1]) * u[1]);
    return [v[0] - k * u[0], v[1], v[2] - k * u[1]];
  };
}

// The shots chained up to and including `to` (to itself counted once it continues another).
function chainRun(p: Project, to: string) {
  const shots = allShots(p);
  const order = reelOrder(p);
  const run: Record<string, true> = {};
  for (let i = order.indexOf(to); i > 0 && shots.find((s) => s.id === order[i])?.seededFrom?.shot === order[i - 1]; i--) run[order[i]] = true;
  return run;
}

// "Example: they meet": the forest example as four shot rows, on the roster's first two characters
// (A: the main one, B: the next one on the stage). Each is a newShot by its size, then who is in it,
// what happens and what is said; the blank shot left from the start goes and the rows count from 1.
const EXAMPLE: { size: SizeId; who: "A" | "B" | "AB"; action: string; says?: { who: "A" | "B"; text: string } }[] = [
  { size: "long", who: "A", action: "A runs" },
  { size: "mid", who: "AB", action: "A finds B" },
  { size: "close", who: "AB", action: "B looks up at A", says: { who: "B", text: "You're late." } },
  { size: "close", who: "AB", action: "A catches their breath", says: { who: "A", text: "I ran." } },
];
export async function exampleShots(id: string) {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  idle(p);
  const shots = allShots(p);
  if (shots.some((s) => s.shot?.action || s.shot?.takes?.length || s.shot?.line)) throw new Error("The example starts on an empty Shot step.");
  const names = castNames(p);
  const two = ["main", ...(p.sceneAssets ?? []).filter((a) => a.kind === "character").map((a) => a.id)].slice(0, 2);
  if (two.length < 2) throw new Error("The example needs two characters: put a second one on the stage in Scene.");
  const ids = { A: two[0], B: two[1] };
  const say = (s: string) => s.replace(/\b[AB]\b/g, (k) => names.get(ids[k as "A" | "B"]) ?? k);
  for (const row of EXAMPLE) {
    await newShot(id, row.size);
    await updateProject(id, (q) => {
      const speaker = row.says ? ids[row.says.who] : row.who === "B" ? ids.B : ids.A;
      const off = row.who === "AB" ? [] : [row.who === "A" ? ids.B : ids.A];
      const action = say(row.action);
      q.camera = { ...q.camera!, subject: speaker === "main" ? undefined : speaker };
      q.shot = {
        ...q.shot!,
        action,
        beats: { start: action },
        off,
        subject: speaker === "main" ? undefined : speaker,
        line: row.says ? { who: speaker, text: row.says.text } : undefined,
      };
    });
  }
  await updateProject(id, (q) => {
    const blank = new Set(shots.map((s) => s.id));
    q.shots = q.shots!.filter((s) => !blank.has(s.id)).map((s, i) => ({ ...s, name: s.name.replace(/^Shot \d+/, `Shot ${i + 1}`) }));
    for (const s of blank) delete q.stash?.[s];
  });
  done(id);
}

// Recreate and Try again on a take in the rail: the shot is set back to what that take was made from
// (its beats, expression, guide, who is in it and whom it is about), so the next take shoots it again;
// the camera is not, it stays as it is now. Returns what the take was made from for the composer.
export async function restoreTake(id: string, raw: unknown) {
  const i = z.number().int().min(0).parse(raw);
  const out: { beats?: { start: string; then?: string; end?: string }; expression?: string } = {};
  await updateProject(id, (q) => {
    idle(q);
    const t = q.shot?.takes[i];
    if (!t) throw new Error("No such take.");
    if (!t.setup) throw new Error("This take is older than its setup: it cannot be made again.");
    const s = t.setup;
    const names = castNames(q);
    const idOf = (n?: string) => [...names].find(([, x]) => x === n)?.[0];
    const off = [...names.keys()].filter((k) => !s.in.includes(names.get(k)!));
    const action = [s.beats.start, s.beats.then, s.beats.end].map((x) => x?.trim()).filter(Boolean).join(", then ");
    const subject = idOf(s.subject);
    q.shot = { ...q.shot!, beats: s.beats, action, expression: s.expression, kind: s.kind, off, subject: subject === "main" ? undefined : subject };
    Object.assign(out, { beats: s.beats, expression: s.expression });
  });
  done(id);
  return out as { beats: { start: string; then?: string; end?: string }; expression?: string };
}
