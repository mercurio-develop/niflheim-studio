import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import { runWorkflow } from "@/lib/comfy";
import type { JobCtx } from "@/lib/jobs";
import { characterImage, fourLegs, viewImage } from "@/lib/progress";
import { styleById } from "@/lib/styles";
import { PYTHON } from "@/lib/python";
import { charDir, charOf, getProject, projectDir, updateProject, type Project, type SheetCell, type SheetRow, type ViewId } from "@/lib/store";

// The character's Ingredients reference sheet (the LTX-2.5 IC-LoRA that keeps who and what is in a
// take), laid out like Lightricks' own sheets: three close-ups of the face and the things they wear
// or carry on top, the turnaround's four views below, the place at the bottom (scripts/make_sheet.py).
// The views are the turnaround's own (painted once, in a relaxed pose); the faces and the items are
// painted here with Qwen-Image-Edit. Server only: these take file paths, the actions call them.

const abs = (id: string, f: string) => path.join(projectDir(id), f);
const rel = (id: string, f: string) => path.relative(projectDir(id), f);
const seed = () => Math.floor(Math.random() * 2 ** 31);
const run = promisify(execFile);
const DRAW = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "make_sheet.py");

const FACES: [string, string, string][] = [
  // "from the front" overflowed Qwen-Image-Edit on the troll's front view (noise on int8, black on
  // fp8 and bf16, every seed); "looking straight at the camera" painted it (14_polishing).
  ["front", "Face · front", "looking straight at the camera"],
  ["threequarter", "Face · three-quarter", "from a three-quarter angle"],
  ["side", "Face · side", "in side profile"],
];
const face = (from: string) => `A close-up portrait of this same character's face ${from}: head and shoulders filling the frame, a calm expression, the same face, hair, markings and colours, the same art style. Plain light grey background, no text.`;
// An animal's close-up is of its head alone: "a portrait, head and shoulders" gave the fox a shirt
// and a man's shoulders, and the views that followed it stood up on two legs.
const animalFace = (from: string) => `A close-up of this same animal's head ${from}: the head and the top of the neck filling the frame, the same muzzle, ears, eyes, fur, markings and colours, the same art style. It is an animal: no clothes, no human body, no shoulders. Plain light grey background, no text.`;
// A prop is painted from these words alone (Z-Image, 01_concept), in the character's style
// (paintCell adds it). Painted as an edit of the character it took the character with it: the
// fox's cup came out in the colour of her trousers, her phone showed her face on its screen.
const item = (thing: string) => `A single ${thing} on its own, a plain everyday object, a clean product shot that shows its shape, colour and details. Nothing else in the picture: no character, no person, no animal, no hands, no eyes or face on it. Plain light grey background, no text.`;
// The style without what only a character has: "big expressive eyes" put googly eyes on the
// kids3d cup and phone, and "cute" alone still drew a smile on the cup.
const propStyle = (style: string | undefined) =>
  styleById(style).phrase.split(/,\s*/).filter((x) => !/\b(eyes?|expressions?|faces?|smil\w*)\b/i.test(x)).join(", ").replace(/\b(cute|kind|friendly)\s+/gi, "");
// Sheets planned before carry the old edit wording; their props are painted with today's words.
const OLD_ITEM = /^Show only the character's /;

// An expression of the face, painted from the front close-up so it stays the same person.
export const expressionCell = (word: string): SheetCell => ({
  id: `expr-${word.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "").slice(0, 16)}`,
  kind: "expression",
  label: word,
  prompt: `Change only the expression of this face: make it ${word}. Keep the same face, hair, markings, colours, head angle, framing, light and art style, and nothing below the neck that is not already there. Plain light grey background, no text.`,
});

// The cells the sheet paints itself: the faces and the items, prompts written out so each can be
// edited and re-rolled.
export function planCells(items: string[], animal = false): SheetCell[] {
  return [
    ...FACES.map(([v, label, from]): SheetCell => ({ id: `face-${v}`, kind: "face", label, prompt: (animal ? animalFace : face)(from) })),
    ...items.map((x, i): SheetCell => ({ id: `item-${i + 1}`, kind: "item", label: x, prompt: item(x) })),
  ];
}

// What a cell is painted from: a face from the turnaround's front (an item from no picture: words
// only, see item). An animal's face comes from the view at its own angle:
// a fox's side profile painted from the front came out as a woman in armour holding a fox.
async function fromOf(id: string, cid: string, cell: SheetCell) {
  const p = await getProject(id);
  if (!p) return null;
  if (cell.kind === "expression") return charOf(p, cid).sheet?.cells.find((c) => c.id === "face-front")?.image ?? null;
  const angle = cell.id.replace(/^face-/, "") as ViewId;
  const own = fourLegs(charOf(p, cid).turnaround?.options) && ["threequarter", "side"].includes(angle) ? viewImage(p, angle, cid) : null;
  return own ?? viewImage(p, "front", cid);
}

export async function paintCell(id: string, cid: string, cell: SheetCell, ctx: JobCtx) {
  const dir = charDir(cid, `sheet/${cell.id}-${Date.now().toString(36)}`);
  if (cell.kind === "item") return paintItem(id, cid, cell, dir, ctx);
  const from = await fromOf(id, cid, cell);
  if (!from) return;
  // A sheet planned before the rewording (FACES) still says "from the front"; it is painted with today's words.
  const prompt = cell.id === "face-front" ? cell.prompt.replace(/(face|head) from the front:/, "$1 looking straight at the camera:") : cell.prompt;
  const [image] = await runWorkflow({ workflow: "01_edit.api.json", onSubmit: ctx.track, set: [["17", "prompt", prompt], ["22", "seed", seed()]], images: [["1", abs(id, from)]], output: "28", outDir: abs(id, dir), check: true });
  if (!(await ctx.alive())) return;
  await updateProject(id, (q) => {
    const c = charOf(q, cid).sheet?.cells.find((x) => x.id === cell.id);
    if (c) Object.assign(c, { image: rel(id, image), cutout: undefined });
  });
}

// A prop from its words and the character's style, one square Z-Image picture, then cut out for
// the sheet's grey cells.
async function paintItem(id: string, cid: string, cell: SheetCell, dir: string, ctx: JobCtx) {
  const p = await getProject(id);
  if (!p) return;
  const words = OLD_ITEM.test(cell.prompt) ? item(cell.label) : cell.prompt;
  const prompt = `${words} ${propStyle(charOf(p, cid).character.style)}.`;
  const [image] = await runWorkflow({ workflow: "01_concept.api.json", onSubmit: ctx.track, set: [["5", "text", prompt], ["8", "seed", seed()], ["7", "batch_size", 1], ["7", "width", 1024], ["7", "height", 1024]], output: "10", outDir: abs(id, dir) });
  if (!(await ctx.alive())) return;
  const [cutout] = await runWorkflow({ workflow: "02_cutout.api.json", onSubmit: ctx.track, images: [["1", image]], output: "6", outDir: abs(id, `${dir}/cut`) });
  if (!(await ctx.alive())) return;
  await updateProject(id, (q) => {
    const c = charOf(q, cid).sheet?.cells.find((x) => x.id === cell.id);
    if (c) Object.assign(c, { image: rel(id, image), cutout: cutout && rel(id, cutout) });
  });
}

// What a shot changes in the sheet it draws (all project-relative paths): the front close-up (an
// expression), the four views (a pose), the props beside the character, and where it is written.
export type SheetOverrides = { face?: string; views?: (string | undefined)[]; props?: string[][]; out?: string };

// The sheet drawn from the turnaround's views and the painted cells, with the place when the
// project has one, or with a shot's overrides. Returns the file and the rows it drew, so a take's
// prompt can say each cell by its place.
// The pictures a sheet is drawn from (project-relative), a shot's overrides applied: the painted
// faces (the first is the front close-up), the items, and the four views (undefined where missing).
// lib/job-sheet.ts reads the same list before anyone clicks.
export function sheetInputs(p: Project, cid: string, o: SheetOverrides = {}) {
  const painted = (kind: SheetCell["kind"]) => (charOf(p, cid).sheet?.cells ?? []).filter((c) => c.kind === kind && c.image);
  const faces = painted("face").map((c) => c.image!);
  if (o.face) faces[0] = o.face;
  const items = painted("item").map((c) => c.cutout ?? c.image!);
  const views = o.views ?? (["front", "threequarter", "side", "back"] as const).map((v) => viewImage(p, v, cid) ?? undefined);
  return { faces, items, views };
}

export async function renderSheet(id: string, cid: string, o: SheetOverrides = {}) {
  const p = await getProject(id);
  const sheet = p ? charOf(p, cid).sheet : undefined;
  if (!p || !sheet) return null;
  const { faces, items, views } = sheetInputs(p, cid, o);
  const out = o.out ?? charDir(cid, `sheet/sheet-${Date.now().toString(36)}.png`);
  const spec = {
    out: abs(id, out),
    faces: faces.map((f) => abs(id, f)),
    items: items.map((f) => abs(id, f)),
    views: views.map((f) => (f ? abs(id, f) : null)),
    props: (o.props ?? []).map((p) => p.map((f) => abs(id, f))),
    set: p.set?.image ? abs(id, p.set.image) : null,
  };
  await mkdir(path.dirname(spec.out), { recursive: true });
  const { stdout } = await run(PYTHON, ["-I", DRAW, JSON.stringify(spec)], { maxBuffer: 1 << 20 });
  return { drawn: out, rows: JSON.parse(stdout) as SheetRow[] };
}

export async function drawSheet(id: string, cid: string) {
  const r = await renderSheet(id, cid);
  if (!r) return;
  await updateProject(id, (q) => {
    const s = charOf(q, cid).sheet;
    if (s) Object.assign(s, { ...r, at: new Date().toISOString(), source: characterImage(q, cid) ?? s.source });
  });
}

// A new sheet for the character's turnaround: faces and items first, then any expressions that
// have no picture yet (they need the front close-up), then drawn. Earlier expression pictures stay.
export async function paintSheet(id: string, cid: string, items: string[], ctx: JobCtx, expressions: string[] = []) {
  const p = await getProject(id);
  const prev = p ? (charOf(p, cid).sheet?.cells.filter((c) => c.kind === "expression") ?? []) : [];
  const expr = expressions.length ? expressions.map((w) => prev.find((c) => c.label === w) ?? expressionCell(w)) : prev;
  const cells = [...planCells(items, !!p && fourLegs(charOf(p, cid).turnaround?.options)), ...expr];
  await updateProject(id, (q) => {
    const s = charOf(q, cid).sheet;
    charOf(q, cid).sheet = { cells, drawn: s?.drawn, rows: s?.rows };
  });
  const first = cells.filter((c) => c.kind !== "expression");
  await ctx.progress(`Painting the sheet: ${first.length} close-ups and things`);
  await Promise.all(first.map((c) => paintCell(id, cid, c, ctx)));
  if (!(await ctx.alive())) return;
  for (const c of expr) {
    if (c.image) continue;
    await ctx.progress(`Painting ${c.label}`);
    await paintCell(id, cid, c, ctx);
    if (!(await ctx.alive())) return;
  }
  await ctx.progress("Drawing the sheet");
  await drawSheet(id, cid);
}
