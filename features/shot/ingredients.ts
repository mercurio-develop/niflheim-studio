// The Ingredients reference sheet in a take (scripts/make_sheet.py draws it). Lightricks' own
// LTX-2.5 Ingredients graph: the IC-LoRA on the model, the sheet held on every frame as a guide
// video at frame 0, cropped out again before decoding (LTXVCropGuides crops every guide). Here it
// goes in before the keyframe guides, so the keys still set where things are and the sheet keeps
// who and what they are. On Comfy Cloud only the 2.3 file exists; Lightricks' 2.5 graph runs it
// on the 2.5 distilled model too.

import type { Project, SceneAsset, SheetRow } from "@/lib/store";
import { hdPass } from "./graph";

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } }>;

export const INGREDIENTS_LORA = process.env.LTX_INGREDIENTS_LORA || "ltx-2.3-22b-ic-lora-ingredients-0.9.safetensors";
// The 2.3 file ships unscaled (its card: 1.4; Lightricks' 2.5 graph: 1.3); the 2.5 file is pre-scaled to 1.0.
export const INGREDIENTS_STRENGTH = INGREDIENTS_LORA.includes("2.5") ? 1 : 1.3;
export const SHEET_NODE = "300";
export const SHEET_FRAMES = 121; // the trained length: 768x448, 121 frames, 24 fps

const FIRST_GUIDE = "31";

export function addIngredients(g: Graph, length: number) {
  g["301"] = { class_type: "LoraLoaderModelOnly", inputs: { model: ["10", 0], lora_name: INGREDIENTS_LORA, strength_model: INGREDIENTS_STRENGTH }, _meta: { title: "Ingredients IC-LoRA" } };
  g["41"].inputs.model = ["301", 0];
  g[SHEET_NODE] = { class_type: "LoadImage", inputs: { image: "sheet.png" }, _meta: { title: "Reference sheet" } };
  g["302"] = { class_type: "ImageScale", inputs: { image: [SHEET_NODE, 0], upscale_method: "lanczos", width: 768, height: 448, crop: "disabled" } };
  // The held sheet is as long as the take: LTXVAddGuide refuses a guide longer than the latent. The
  // card wants it at least 121 frames, so a shot with a sheet should be 5 s (SHEET_FRAMES); at 97
  // it still runs (04_shot proof v2) but outside the trained bucket.
  g["303"] = { class_type: "RepeatImageBatch", inputs: { image: ["302", 0], amount: length } };
  g["304"] = { class_type: "GetICLoRAParameters", inputs: { iclora_model: ["301", 0] } };
  g["305"] = {
    class_type: "LTXVAddGuide",
    inputs: { positive: ["22", 0], negative: ["22", 1], vae: ["11", 0], latent: ["30", 0], image: ["303", 0], frame_idx: 0, strength: 1, iclora_parameters: ["304", 0] },
    _meta: { title: "Guide: reference sheet" },
  };
  g[FIRST_GUIDE].inputs = { ...g[FIRST_GUIDE].inputs, positive: ["305", 0], negative: ["305", 1], latent: ["305", 2] };
}

// The rows scripts/make_sheet.py drew, top to bottom; its cell labels (face, front,
// three-quarter, side, back, item1..3, prop1:1.., place) are the contract sheetPrompt reads.
export type SheetRows = SheetRow[];
export type SheetElement = { name: string; description?: string; kind?: "object" | "character" };

// "a young lantern keeper in a hooded wool coat, leather satchel" becomes the young lantern keeper,
// described as in a hooded wool coat, leather satchel: how a sheet's prompt names its character.
export function whoOf(prompt: string): SheetElement {
  const [first, ...rest] = prompt.split(",");
  const [name, wearing] = first.split(/ in (?=a |an |the )/);
  return { name: name.trim().replace(/^(a|an) /, "the ") || "the character", description: [wearing && `in ${wearing}`, ...rest].filter(Boolean).join(",").trim() };
}

// Florence-2 names the character by what it looks like ("a small blue dinosaur" for a cyan dragon),
// and the take then plays that. When the caption does not say the character's own noun, its first
// guess becomes the character's name and later mentions their noun. others: names on the stage
// (props, cast) that are never swapped.
// A word it has no list entry for ("an orc standing", "The gorilla is holding") is caught by what
// a figure does after it, so the take never plays a creature nobody made.
const GUESS = "dinosaur|dragon|lizard|reptile|creature|monster|animal|beast|cartoon character|character|figure|toy|doll|mascot|alien|troll|ogre|giant|robot|knight|man|woman|boy|girl|person|kid|child";
const DOING = "standing|sitting|walking|running|holding|facing|looking|wearing|carrying|jumping|kneeling|lying|crouching|perched|smiling|leaning|reaching|dancing|flying|raising";
export function figureNouns(caption: string) {
  const said = caption.matchAll(new RegExp(`\\b(?:a|an|the)\\s+(?:[\\w-]+\\s+){0,3}?([a-z-]+)\\s+(?:is\\s+|are\\s+)?(?:${DOING})\\b`, "gi"));
  return [...new Set([...said].map((m) => m[1].toLowerCase()))].filter((w) => !/^(and|or|but|with|who|that|which|while|also|still|now)$/.test(w));
}
// "a hulking forest troll with mossy skin" -> "the hulking forest troll": how later mentions say them.
export const shortName = (prompt: string) => whoOf(prompt).name.split(/ (?:with|wearing|holding|carrying|in|on|of|who|that) /)[0];
// Who and what can be in a shot by the names the roster gives them (allCharacters): the main
// character's own name once renamed, a cast member's, an object's; "main" first.
export function castNames(p: Pick<Project, "character" | "characterName" | "cast" | "sceneAssets">): Map<string, string> {
  const main = p.characterName?.trim() || shortName(p.character.prompt ?? "").replace(/^the /, "") || "The character";
  return new Map([["main", main], ...(p.sceneAssets ?? []).map((a) => [a.id, p.cast?.find((m) => m.id === a.cid)?.name ?? a.name] as [string, string])]);
}
// name: their roster name ("Ari"), said for the first guess instead of what they look like.
export function nameInCaption(caption: string, prompt: string, others: string[] = [], name?: string) {
  const full = shortName(prompt);
  const noun = full.split(/\s+/).at(-1)?.toLowerCase();
  if (!noun || noun === "character" || new RegExp(`\\b${noun}s?\\b`, "i").test(caption) || (name && caption.toLowerCase().includes(name.toLowerCase()))) return caption;
  const keep = new Set(others.map((x) => x.toLowerCase()));
  const guesses = [...new Set([...GUESS.split("|"), ...figureNouns(caption)])].filter((g) => !keep.has(g));
  const first = new RegExp(`\\b(?:a|an|the)\\s+(?:[\\w-]+\\s+){0,3}?(?:${guesses.join("|")})(s?)\\b`, "i");
  if (!first.test(caption)) return caption;
  const out = caption.replace(first, (m, s: string) => {
    const said = s ? `the ${noun}s` : (name ?? full);
    return /^[A-Z]/.test(m) ? said.charAt(0).toUpperCase() + said.slice(1) : said;
  });
  return out.replace(new RegExp(`\\b(${guesses.join("|")})(s?)\\b`, "gi"), (_m, _g, s: string) => noun + s);
}

// The keys' captions with the main character named; left as said when another character stands on
// the stage (the creature in a caption may be them).
export function namedCaptions(p: Pick<Project, "character" | "characterName" | "sceneAssets" | "keyframes">) {
  const caps = p.keyframes?.captions ?? [];
  const assets = p.sceneAssets ?? [];
  if (assets.some((a) => a.kind === "character" && a.at)) return caps;
  return caps.map((x) => (x ? nameInCaption(x, p.character.prompt ?? "", assets.map((a) => a.name), p.characterName) : x));
}

const sentence = (x: string) => x.trim().replace(/[.\s]+$/, "");
const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const VIEWS = ["front", "three-quarter", "side", "back"];

// The sheet said cell by cell, in the model card's two parts, "Reference sheet:" (the cells) then
// "Generated video:" (what happens). Each cell is one plain sentence, in the sheet's order: the
// card's labels ("**Top Row Left (Character):** ...") were painted into the take as written words
// (358a0d3b03 take mvzjrhuw, "Top Row (Character)"); without them the same seed keeps the same face
// and turnaround with no text (docs/decisions/sheet-text-off-screen.md). A negative prompt cannot
// stop it: the distilled graph runs at CFG 1. items: what the character wears or carries, in the
// order the sheet shows them.
export function sheetPrompt(rows: SheetRows, who: SheetElement, props: SheetElement[], place?: string, items: string[] = []) {
  const lines = ["Reference sheet:"];
  const desc = who.description ? `, ${sentence(who.description)}` : "";
  for (const row of rows) {
    const faces = row.cells.filter((c) => c === "face").length;
    if (faces) lines.push(`${faces > 1 ? `${faces} close-ups of the face` : "A close-up of the face"} of ${who.name}${faces > 1 ? ", from the front, three-quarter and side" : ""}${desc}.`);
    const shownItems = row.cells.filter((c) => c.startsWith("item")).map((c) => items[Number(c.slice(4)) - 1]).filter(Boolean);
    if (shownItems.length) lines.push(`${capital(who.name)}'s ${shownItems.join(" and ")}, each on its own.`);
    if (row.cells.some((c) => VIEWS.includes(c))) lines.push(`${capital(who.name)}, full body, seen from the front, three-quarter, side and back, the same look in every view${desc}.`);
    const shown = new Set(row.cells.filter((c) => c.startsWith("prop")).map((c) => Number(c.slice(4, c.indexOf(":"))) - 1));
    [...shown].forEach((i) => {
      const p = props[i];
      if (!p) return;
      lines.push(`${capital(p.name)}${p.description ? `, ${sentence(p.description)}` : ""}, seen from several angles.`);
    });
    if (row.cells.includes("place")) lines.push(`${capital(place ? sentence(place) : "the place")}.`);
  }
  return lines.join("\n");
}

// A character take: only the first key guides it (frame 0, LTX-2.5's own image guide); the last key
// and any middle ones come out, and the sheet carries who they are for the rest (05_submit proof v3:
// the sheet alone kept the right character with no pop-ins).
export function firstKeyOnly(g: Graph) {
  for (const n of Object.keys(g)) if (["2", "4", "6", "32"].includes(n) || Number(n) >= 200 && Number(n) < 300) delete g[n];
  g["34"].inputs.video_latent = ["31", 2];
  for (const n of ["41", "51"]) g[n].inputs = { ...g[n].inputs, positive: ["31", 0], negative: ["31", 1] };
  hdPass(g);
}

// A -> B: a character take held at both ends, Key A at frame 0 (node 1) and Key B at the last
// frame (node 2, frame -1), with the sheet (305) still first in the chain. Only the middle keys
// come out, so the take cannot jump between them. start: how firmly frame 0 holds, 1 when it is
// the previous segment's own last frame (the seam then has nothing to blend).
export function firstAndLastKeys(g: Graph, start?: number) {
  for (const n of Object.keys(g)) if (Number(n) >= 200 && Number(n) < 300) delete g[n];
  if (start !== undefined) g[FIRST_GUIDE].inputs.strength = start;
  g["32"].inputs = { ...g["32"].inputs, positive: [FIRST_GUIDE, 0], negative: [FIRST_GUIDE, 1], latent: [FIRST_GUIDE, 2], frame_idx: -1 };
  g["34"].inputs.video_latent = ["32", 2];
  for (const n of ["41", "51"]) g[n].inputs = { ...g[n].inputs, positive: ["32", 0], negative: ["32", 1] };
  hdPass(g);
}

// Keys A, B, C, D as the segments between them: A_B, B_C, C_D, each from one key to the next.
export type Segment<T> = { name: string; from: T; to: T };
export function chainPairs<T>(keys: T[]): Segment<T>[] {
  const letter = (i: number) => String.fromCharCode(65 + i);
  return keys.slice(1).map((to, i) => ({ name: `${letter(i)}_${letter(i + 1)}`, from: keys[i], to }));
}

// The sheet alone, without keyframes (Lightricks' own Ingredients graph): the keyframe guides come
// out and the sampler, the audio-video latent and the crop read the sheet's guide directly.
export function sheetOnly(g: Graph) {
  for (const n of ["1", "2", "3", "4", "5", "6", "31", "32"]) delete g[n];
  for (const n of Object.keys(g)) if (Number(n) >= 200 && Number(n) < 300) delete g[n];
  g["34"].inputs.video_latent = ["305", 2];
  for (const n of ["41", "51"]) g[n].inputs = { ...g[n].inputs, positive: ["305", 0], negative: ["305", 1] };
  hdPass(g);
}

// @lantern in the action names a scene asset: its picture goes with the take (reference images) and
// the prompt says its name. A handle is the name lowercased, with spaces as dashes or none.
export const slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");
export function resolveHandles(text: string, assets: SceneAsset[]) {
  const refs: { name: string; file: string }[] = [];
  const unknown: string[] = [];
  const out = text.replace(/@([\w-]+)/g, (_m, h: string) => {
    const a = assets.find((x) => slug(x.name) === slug(h));
    if (!a?.image) {
      unknown.push(h);
      return h;
    }
    if (!refs.some((r) => r.file === a.image)) refs.push({ name: a.name, file: a.image });
    return a.name;
  });
  return { text: out, refs, unknown: [...new Set(unknown)] };
}

// The handles' pictures as LoadImage nodes of their own (500+), one per asset.
export const HANDLE_NODE = (i: number) => String(500 + i);
export function addHandleImages(g: Graph, names: string[]) {
  names.forEach((name, i) => {
    g[HANDLE_NODE(i)] = { class_type: "LoadImage", inputs: { image: "handle.png" }, _meta: { title: `Reference: ${name}` } };
  });
}

export const withSheet =(sheet: string, video: string) => `${sheet}\n\nGenerated video: ${video}`;

// What the model is told, part by part (model-prompt.tsx shows one box each): the sheet's cells
// (a Character take only), then the Generated video paragraph in order (place, who, action, line,
// style), and the negative apart. Joined, the paragraph reads as shotPrompt has always written it.
export const PROMPT_PARTS = ["sheet", "place", "who", "action", "line", "style", "negative"] as const;
export type PromptPart = (typeof PROMPT_PARTS)[number];
export type PromptParts = Partial<Record<PromptPart, string>>;
const VIDEO_PARTS = ["place", "who", "action", "line", "style"] as const;
export const videoOf = (x: PromptParts) => VIDEO_PARTS.map((k) => x[k]?.trim()).filter(Boolean).join(" ");
export const joinParts = (x: PromptParts) => (x.sheet?.trim() ? withSheet(x.sheet.trim(), videoOf(x)) : videoOf(x));
