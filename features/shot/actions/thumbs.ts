"use server";

import path from "node:path";
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { z } from "zod";
import { projectDir } from "@/lib/store";

// The Size and Camera choices' thumbs (option-cards.tsx): small stills and short loops of this
// project's stage, captured in the browser. They sit in shot/thumbs/<hash of the stage key>/, one
// folder per stage and placement; a new stage key gets a new folder and the old ones go.
const Id = z.string().regex(/^[0-9a-f]{10}$/);
const Key = z.string().min(1).max(4000);
const Option = z.string().regex(/^(size|move)-[a-z-]{1,24}$/);
const Frame = z.instanceof(File).refine((f) => f.type === "image/jpeg" && f.size < 200 * 1024, "Each thumb frame must be a JPEG under 200 KB.");

const folder = (key: string) => createHash("sha1").update(key).digest("hex").slice(0, 16);
const root = (id: string) => path.join(projectDir(id), "shot/thumbs");

// The thumbs made for this stage key: each option's frames, as files under the project, in order.
export async function thumbsFor(rawId: unknown, rawKey: unknown): Promise<Record<string, string[]>> {
  const id = Id.parse(rawId);
  const dir = folder(Key.parse(rawKey));
  const names = await readdir(path.join(root(id), dir)).catch(() => [] as string[]);
  const out: Record<string, string[]> = {};
  for (const n of names.sort()) {
    const m = /^((?:size|move)-[a-z-]+)-(\d+)\.jpg$/.exec(n);
    if (m) (out[m[1]] ??= []).push(`shot/thumbs/${dir}/${n}`);
  }
  return out;
}

// One option's frames (frame0..frameN in the form), saved under the stage key; folders of other
// keys are removed, since the stage they showed is gone.
export async function saveThumb(rawId: unknown, rawKey: unknown, rawOption: unknown, form: FormData): Promise<string[]> {
  const id = Id.parse(rawId);
  const dir = folder(Key.parse(rawKey));
  const option = Option.parse(rawOption);
  const frames = z.array(Frame).min(1).max(12).parse([...form.keys()].filter((k) => /^frame\d+$/.test(k)).sort((a, b) => +a.slice(5) - +b.slice(5)).map((k) => form.get(k)));
  const base = root(id);
  await mkdir(path.join(base, dir), { recursive: true });
  for (const other of await readdir(base)) if (other !== dir) await rm(path.join(base, other), { recursive: true, force: true });
  const files: string[] = [];
  for (const [i, f] of frames.entries()) {
    const name = `${option}-${String(i).padStart(2, "0")}.jpg`;
    await writeFile(path.join(base, dir, name), Buffer.from(await f.arrayBuffer()));
    files.push(`shot/thumbs/${dir}/${name}`);
  }
  return files;
}
