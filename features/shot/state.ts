import { frameCount, SIZES } from "@/lib/camera";
import { mainInShot, placementStale, sceneKey, shotAssets } from "@/lib/progress";
import type { CameraMove, ShotPreset, SizeId, Vec } from "@/lib/camera";
import type { LayoutClip, Project, ShotKind } from "@/lib/store";

// What the Shots page and the take action both need to know about the active shot. Plain helpers
// (not server actions), shared by app/p/[id]/shot/page.tsx and features/shot/actions/shot.ts.

// The clay clip's frames share one upload under the 11 MB body limit (next.config.ts): each frame
// may take its share of 10.5 MB (108 KB at 4 s, 44 KB at 10 s). A detailed stage made a fixed
// 44 KB cap refuse every 4 s clip (05_submit demo).
export const clayFrameMax = (frames: number) => Math.floor((10.5 * 1024 * 1024) / Math.max(1, frames));

// Whether the clay clip guides a take of this length: a stage capture of today's stage (key, drawn
// without the characters: bare), or an imported video (follows itself, not the stage). strict: the
// exact length (the pair, the browser's capture check); else a longer clip is trimmed.
export const clipCurrent = (c: LayoutClip | null | undefined, length: number, key: string | null, strict = false) =>
  !!c && (strict ? c.frames === length : c.frames >= length) && (c.source === "upload" || (c.key === key && !!c.bare));

// The placed asset a shot without the main character is about: the one it names, else the first shown.
export function subjectOf(p: Project) {
  if (mainInShot(p)) return null;
  const on = shotAssets(p).filter((a) => a.at);
  return on.find((a) => a.id === p.shot?.subject) ?? on[0] ?? null;
}

// The project as the shot's prompts see it: only who and what is in the shot, and with the main
// character out, the subject in their place (its name and description, a cast member's sheet and
// poses; an object has no sheet). Keys and staleness read the project itself (sceneKey).
export function asShot(p: Project): Project {
  const assets = shotAssets(p);
  const s = subjectOf(p);
  if (!s) return { ...p, sceneAssets: assets };
  const member = s.kind === "character" ? p.cast?.find((m) => m.id === s.cid) : undefined;
  const about = member?.character.prompt ?? (s.prompt && s.prompt.toLowerCase() !== s.name.toLowerCase() ? `${s.name}, ${s.prompt}` : s.name);
  return { ...p, character: { ...p.character, prompt: about }, sheet: member?.sheet, poses: member?.poses ?? [], sceneAssets: assets.filter((a) => a.id !== s.id) };
}

// Why the keyframes cannot guide a take, or null when they can: every key painted, covering today's
// move, and drawn from today's stage (a key of a stage that has changed since, say with someone
// who has left it, paints them into the take: the cat-headed walker, 05_submit 2026-10-29).
// The beats the keys were painted with (keyframes.ts beatOf): typed after the keys, or changed
// since, they are not in the picture until the keys are painted again.
export const beatsKey = (p: Project) => {
  const b = p.shot?.beats;
  return b ? JSON.stringify([b.start, b.then, b.end].map((x) => x?.trim() ?? "")) : "";
};
export const beatsStale = (p: Project) => !!p.keyframes && (p.keyframes.beats ?? "") !== beatsKey(p);

// need: the keys the take reads (keysNeeded); Key 1 by default, which every guided take reads.
export function keysProblem(p: Project, need: number[] = [0]): string | null {
  const k = p.keyframes;
  if (!p.camera || !k?.keys.length || need.some((i) => !k.keys[i])) return "Make the keyframes first.";
  if ((k.full ?? k.frames.at(-1)) !== frameCount(p.camera.seconds) - 1) return "The camera move changed since the keyframes were made: make them again.";
  if (placementStale(p) === "turnaround") return "Cut out the new turnaround on Scene first, then make the keyframes.";
  // Key 1 from an imported video follows the video, not the stage.
  if (k.source !== "upload" && k.key !== sceneKey(p)) return "The stage changed since the keyframes were made (someone moved, came or left, or the character was recut): make them again.";
  if (beatsStale(p)) return "What happens changed since the keyframes were painted: paint them again.";
  return null;
}

// The keys a take reads, so only those are painted (decision 0016): a camera take with today's clay
// clip (Layout-to-Render) and a character take from Key 1 read Key 1 alone, a character take to the
// last key (toKey) reads both ends, a sheet-only take none, and a camera take without the clip every
// key. clay: a clay clip is being joined for this shoot (One Shoot), so it counts as today's. A camera
// take with the clip that ends on the last key (toKey, decision 0017) reads both ends.
// n: how many keys are being captured (One Shoot, before they are saved); else the saved ones.
export function keysNeeded(p: Project, o: { fromKey: boolean; toKey?: boolean; clay?: boolean; n?: number }): number[] {
  const k = p.keyframes;
  const n = o.n ?? k?.raw.length ?? 1;
  if ((p.shot?.kind ?? suggestedKind(p)) === "character") return !o.fromKey ? [] : o.toKey && n > 1 ? [0, n - 1] : [0];
  const length = k?.full !== undefined ? k.frames.at(-1)! + 1 : p.camera ? frameCount(p.camera.seconds) : 0;
  const clip = o.clay || clipCurrent(p.layout, length, sceneKey(p));
  return clip ? (o.toKey && n > 1 ? [0, n - 1] : [0]) : Array.from({ length: n }, (_, i) => i);
}

// The kind a shot is suggested to be (decision 0014, 11_simple one-guide; 14_polishing guide-from-size):
// a move through the set (a walk, or a walking preset before the actor stands on the stage) is about
// the camera (its keyframes); a spoken line, a Mid, Close-up or Over-the-shoulder size, or a still,
// close or first-person shot that stays on its mark is about the character (the sheet, with Key 1
// when the face matches); any other moving camera follows its keyframes.
const walks = (m: CameraMove) => {
  const at = (v?: Vec) => v?.join(",") ?? "";
  if (m.walk && at(m.walk.from) !== at(m.walk.to)) return true;
  if (SHOT_TYPES.some((t) => t.id === m.preset && t.actor !== "stands")) return true;
  return new Set((m.moments ?? []).map((x) => at(x.marks.main?.at)).filter(Boolean)).size > 1;
};
export const suggestedKind = (p: Project): ShotKind => {
  const m = p.camera;
  if (m && walks(m)) return "camera";
  if (!m || p.shot?.line?.text.trim()) return "character";
  if (m.size && m.size !== "long") return "character";
  return m.move === "static" || ["close", "pov"].includes(m.framing ?? "") ? "character" : "camera";
};

// The shot presets: framing, camera move and what the actor does, chosen together with one click
// (Camera, and New shot). They are the moves that held in the 05_submit tests: a standing actor
// with a simple move, or one short walk; a walk with a moving camera popped the most, and walking
// off never happened. Each was checked on the fox, the troll and the keeper: never too close, the
// actor in frame (lib/camera.ts presetMove). Mid and close shots follow their keyframes (faces
// matched to the sheet). The bare controls stay under More.
export const SHOT_TYPES: (ShotPreset & { label: string; line: string; kind: ShotKind })[] = [
  { id: "establish", label: "Establish", line: "From the painting's own view, the camera pushes in slowly; they stand in the place.", framing: "painting", move: "push", amount: 0.8, seconds: 4, actor: "stands", kind: "camera" },
  { id: "across", label: "Walk across", line: "The painting's own view holds; they cross the frame.", framing: "painting", move: "static", amount: 0, seconds: 4, actor: "across", kind: "camera" },
  { id: "approach", label: "Approach", line: "They walk up to their mark as the camera eases back.", framing: "long", move: "pull", amount: 0.8, seconds: 4, actor: "approach", kind: "camera" },
  { id: "orbit", label: "Hero orbit", line: "The camera circles them, 30 degrees; they stand.", framing: "mid", move: "arc", amount: 30, seconds: 4, actor: "stands", kind: "camera" },
  { id: "reaction", label: "Reaction", line: "Close on their face; the camera holds.", framing: "close", move: "static", amount: 0, seconds: 4, actor: "stands", kind: "character" },
];

// The shot's size (lib/camera.ts SIZES), for the shot row: the one it was set from, else the one
// its framing reads as; none for the painting's view, first person or a free camera.
export const sizeOf = (m?: CameraMove | null): SizeId | undefined => m?.size ?? SIZES.find((x) => x.id === m?.framing)?.id;

// What Shoot still needs, as its one Missing line (shot-step.tsx), or null when it can shoot. A
// character take from key 1 needs that key painted or the stage there to draw it; a camera take
// needs the keys or the clay clip, both drawn from the stage. Shoot is locked on it: no take is
// quietly shot from words or the sheet alone in its place.
export function shootMissing(x: { kind: ShotKind; fromKey: boolean; keysReady: boolean; canDraw: boolean; action: string; sheet: boolean; anyoneIn: boolean }): string | null {
  const needs: string[] = [];
  if (x.action.trim().length < 3) needs.push("what happens");
  if (!x.anyoneIn) needs.push("someone in the shot");
  if (x.kind === "character" && !x.sheet) needs.push("the character's sheet");
  if (!x.keysReady && !x.canDraw && (x.kind === "camera" || x.fromKey)) needs.push(x.kind === "camera" ? "the keys or the clay clip from the stage" : "key 1 from the stage");
  return needs.length ? `Missing: ${needs.join(", ")}` : null;
}
