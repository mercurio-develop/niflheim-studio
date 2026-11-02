"use server";

import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { cropBox, pngSize, removePrompt, type Box } from "@/lib/brush";
import { runWorkflow } from "@/lib/comfy";
import { cancelJob, startJob } from "@/lib/jobs";
import { getProject, projectDir, updateProject, type Project, type SetData, type SetEdit } from "@/lib/store";
import { styleById } from "@/lib/styles";
import { StyleId } from "@/features/character/schemas";

// ---- Editing the picked set picture with the character editor's brush graphs (01_change,
// 01_fill, 01_remove, 01_parts) and a whole-picture restyle (01_edit). Each edit is a new file
// under set/edit/, added to set.options and set.paintings; set.edit keeps the history. The edit
// does not become the set image by itself: Use this (pickSet) picks it and rebuilds the stage.

const abs = (id: string, f: string) => path.join(projectDir(id), f);
const rel = (id: string, f: string) => path.relative(projectDir(id), f);
const stamp = () => Date.now().toString(36);
const newSeed = () => Math.floor(Math.random() * 2 ** 31);
const done = (id: string) => revalidatePath(`/p/${id}/scene`);
const KEY = "set-edit";

const Strokes = z.object({ x: z.number().min(0), y: z.number().min(0), width: z.number().positive(), height: z.number().positive() });
const Part = z.string().trim().toLowerCase().min(2).max(40).regex(/^[a-z][a-z \-]*$/, "Use plain words, e.g. lamp.");

// A set painting is a place: told so, Qwen keeps it empty of people and in the painting's own look.
const about = (s: SetData) =>
  `This is a close-up of a painted set${s.prompt ? `: ${s.prompt}` : ""}. Match this picture's own art style exactly: the same shapes, level of detail, line work, shading, lighting and palette, nothing more detailed or realistic than the rest of it. No people.`;

// The picture the editor works on: the newest edit of the picked painting, else the painting.
function pictureOf(p: Project | null) {
  const s = p?.set;
  if (!s?.image) throw new Error("Pick a set picture first.");
  const own = s.edit?.base === s.image || s.edit?.versions.some((v) => v.image === s.image);
  const image = (own && s.edit?.versions.at(-1)?.image) || s.image;
  if (!/\.png$/.test(image)) throw new Error("Only a PNG set picture can be edited; paint one or upload a PNG.");
  return { s, image, base: own ? s.edit!.base : s.image };
}

// A new version on top of the history (a new history when the editor was opened on another picture).
const pushEdit = (id: string, base: string, from: string, image: string, label: string) =>
  updateProject(id, (q) => {
    const s = q.set;
    if (!s) return;
    if (s.edit?.base !== base) s.edit = { base, versions: [] };
    if ((s.edit.versions.at(-1)?.image ?? base) !== from) throw new Error("The set picture changed while it was being edited.");
    s.edit.versions.push({ image, label });
    s.edit.parts = undefined;
    s.paintings.push(image);
    s.options = [...(s.options ?? []).filter((o) => o !== image), image];
  });

async function saveMask(id: string, mask: FormDataEntryValue | null) {
  if (!(mask instanceof File) || mask.type !== "image/png" || mask.size > 8_000_000) throw new Error("The selection did not come through; try again.");
  const file = abs(id, `set/edit/selections/${stamp()}.png`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await mask.arrayBuffer()));
  return file;
}

// Change, add or remove with the brush: the browser sends the mask (white = selected), its box,
// and the words. Only the masked close-up is repainted and pasted back; the rest stays as it was.
export async function editSet(id: string, form: FormData) {
  const kind = z.enum(["change", "add", "remove"]).parse(form.get("kind") ?? "change");
  const text = z.string().trim().max(300).parse(form.get("text") ?? "");
  if (kind !== "remove" && text.length < 2) throw new Error(kind === "change" ? "Say what it becomes." : "Say what to add.");
  const what = z.string().trim().max(40).parse(form.get("what") ?? "");
  let raw: unknown = null;
  try { raw = JSON.parse(String(form.get("box") ?? "null")); } catch {}
  const strokes: Box = Strokes.parse(raw);
  const p = await getProject(id);
  const { s, image: from, base } = pictureOf(p);
  if (p?.jobs.set?.status === "running") throw new Error("The stage is being built; wait or stop it first.");
  const mask = await saveMask(id, form.get("mask"));
  const label = kind === "change" ? `${what || "selection"} → ${text}` : kind === "add" ? `+ ${text}` : `− ${what || "selection"}`;
  const detail = kind === "change" ? `Changing the ${what || "selection"}` : kind === "add" ? `Adding ${text}` : `Removing ${what || "the selection"}`;
  await startJob(id, KEY, async (ctx) => {
    const source = abs(id, from);
    const box = cropBox(strokes, await pngSize(source), kind === "remove" ? undefined : { grow: 2.0, min: 448 });
    const crop = (n: string): [string, string, number][] => [[n, "x", box.x], [n, "y", box.y], [n, "width", box.width], [n, "height", box.height]];
    const old = what ? `the ${what}` : "what was there";
    const prompt =
      kind === "remove"
        ? removePrompt(what)
        : kind === "add"
          ? `${about(s)} The flat grey shape is a placeholder: replace all of it. Paint ${text} inside it, whole, nothing cut off, at a natural size for this place; the rest of the grey becomes what is around it. No grey left. Same art style, lighting and colours as the rest; everything outside the shape stays exactly the same.`
          : `${about(s)} The flat grey shape is where ${old} was: replace all of it. Paint ${what ? `the ${what}` : "it"} again so that it is ${text}, whole, solid and standing naturally in the room, filling the shape; the rest of the grey becomes what is around it. No grey left. Everything else stays exactly the same.`;
    const [file] = await runWorkflow({
      onSubmit: ctx.track,
      workflow: kind === "remove" ? "01_remove.api.json" : kind === "add" ? "01_fill.api.json" : "01_change.api.json",
      set: [["17", "prompt", prompt], ["22", "seed", newSeed()], ...crop("4"), ...crop("5"), ["27", "x", box.x], ["27", "y", box.y]],
      images: [["1", source], ["2", mask]],
      output: "28",
      outDir: abs(id, `set/edit/${stamp()}-${kind}`),
    });
    if (!(await ctx.alive())) return;
    await pushEdit(id, base, from, rel(id, file), label);
  }, detail);
  done(id);
}

// The whole picture repainted in another style (01_edit), the same room and things in it.
export async function restyleSet(id: string, rawStyle: string) {
  const style = styleById(StyleId.parse(rawStyle));
  const { image: from, base } = pictureOf(await getProject(id));
  await startJob(id, KEY, async (ctx) => {
    const [file] = await runWorkflow({
      onSubmit: ctx.track,
      workflow: "01_edit.api.json",
      set: [["17", "prompt", `Repaint this exact place as ${style.phrase}. Keep the same room, layout, objects, camera and lighting direction; no people. Colours and rendering follow the new style.`], ["22", "seed", newSeed()]],
      images: [["1", abs(id, from)]],
      output: "28",
      outDir: abs(id, `set/edit/${stamp()}-restyle-${style.id}`),
    });
    if (!(await ctx.alive())) return;
    await pushEdit(id, base, from, rel(id, file), `Style: ${style.label}`);
  }, `Repainting the set as ${style.label}`);
  done(id);
}

// Find a named thing in the picture (SAM 3), so it can be selected by name ("espresso machine").
export async function maskSetPart(id: string, rawPart: string) {
  const part = Part.parse(rawPart);
  const { s, image, base } = pictureOf(await getProject(id));
  const shown = (e?: SetEdit) => e?.base === base && (e.versions.at(-1)?.image ?? base) === image;
  if (shown(s.edit) && s.edit!.parts && Object.hasOwn(s.edit!.parts, part)) return;
  await startJob(id, KEY, async (ctx) => {
    const [mask] = await runWorkflow({
      onSubmit: ctx.track,
      workflow: "01_parts.api.json",
      set: [["2", "prompt", part]],
      images: [["1", abs(id, image)]],
      output: "4",
      outDir: abs(id, `set/edit/masks/${stamp()}-${part.replace(/ /g, "-")}`),
    });
    if (!(await ctx.alive())) return;
    await updateProject(id, (q) => {
      if (!q.set) return;
      if (!q.set.edit && q.set.image === base) q.set.edit = { base, versions: [] }; // the first find opens the history
      const e = q.set.edit;
      if (shown(e)) e!.parts = { ...e!.parts, [part]: rel(id, mask) };
    });
  }, `Finding the ${part}`);
  done(id);
}

// Back one edit. The undone picture leaves the options (it stays in paintings); if it was the set
// image, the picture before it is picked again, and the caller rebuilds the stage (rebuildStage).
export async function undoSetEdit(id: string) {
  const p = await updateProject(id, (q) => {
    const s = q.set;
    const last = s?.edit?.versions.at(-1);
    if (!s?.edit || !last) throw new Error("Nothing to undo.");
    s.edit.versions.pop();
    s.edit.parts = undefined;
    s.options = (s.options ?? []).filter((o) => o !== last.image);
    if (s.image === last.image) s.image = s.edit.versions.at(-1)?.image ?? s.edit.base;
  });
  done(id);
  return { image: p.set?.image ?? null, stale: !!p.set?.stage && p.set.stage.image !== p.set.image };
}

export async function cancelSetEdit(id: string) {
  await cancelJob(id, KEY);
  done(id);
}

// The set editor's job, read by the editor itself while it runs (the scene page passes the set and
// stage jobs only).
export async function setEditJob(id: string) {
  return (await getProject(id))?.jobs[KEY] ?? null;
}
