import { readFile, mkdir, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { PYTHON } from "./python";
import { Comfy } from "@comfyorg/sdk";
import { peakGb as vramPeak } from "./vram";

// All ComfyUI traffic goes through here (Comfy SDK -> COMFY_BASE_URL). Server only.
// A blank COMFY_BASE_URL means Comfy Cloud (the SDK's own rule), with COMFY_API_KEY as the key.

const WORKFLOWS = path.join(/* turbopackIgnore: true */ process.cwd(), "workflows");

let client: Comfy | null = null;
function comfy(): Comfy {
  client ??= new Comfy(process.env.COMFY_API_KEY ? { apiKey: process.env.COMFY_API_KEY } : {});
  return client;
}

const CLOUD = "https://cloud.comfy.org";
function comfyBase(): string {
  return process.env.COMFY_BASE_URL?.trim().replace(/\/+$/, "") || CLOUD;
}
export function onCloud(): boolean {
  return comfyBase() === CLOUD;
}
function auth(): Record<string, string> {
  return process.env.COMFY_API_KEY ? { Authorization: `Bearer ${process.env.COMFY_API_KEY}` } : {};
}

export type RunSpec = {
  workflow: string; // file name in workflows/, e.g. "01_concept.api.json" (or the name of `graph`)
  graph?: Graph; // a graph built in code (lib/llm-workflow.ts), used instead of the file
  peakGb?: number; // VRAM peak for a graph lib/vram.ts does not list
  set?: [node: string, field: string, value: unknown][];
  images?: [node: string, filePath: string][]; // LoadImage nodes
  videos?: [node: string, filePath: string][]; // LoadVideo nodes (input "file")
  output: string; // node id whose outputs we keep
  outDir: string; // absolute folder for downloaded files
  ext?: string; // file extension for outputs (default png)
  timeoutMs?: number;
  onSubmit?: (comfyJobId: string) => unknown; // so the job can be cancelled while it runs
  edit?: (graph: Record<string, { class_type: string; inputs: Record<string, unknown> }>) => void; // reshape the graph before it is sent (e.g. one guide per keyframe)
  check?: boolean; // check the picture for noise or a flat frame (scripts/broken_picture.py) and paint it again; default: the graphs in PAINTS
};

// Local card guard: refuse before queue what cannot run here. Never on Comfy Cloud; never throws
// for a ComfyUI that is down or answers oddly (submit then says what is down).
const GB = 1024 ** 3;
const MODEL_FILE = /\.(safetensors|ckpt|pt|pth|gguf|sft)$/i;
export type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

async function localJson(route: string): Promise<any | null> {
  try {
    const base = process.env.COMFYUI_URL ?? "http://127.0.0.1:8188";
    const res = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// A model file the graph names that this ComfyUI does not list (ComfyUI would answer 422 value_not_in_list).
// If a 2.3 <-> 2.5 sibling exists locally (e.g. ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors), swap it in place.
async function missingModels(graph: Graph): Promise<string[]> {
  const info = new Map<string, any>();
  const missing = new Set<string>();
  for (const node of Object.values(graph)) {
    for (const [field, value] of Object.entries(node.inputs ?? {})) {
      if (typeof value !== "string" || !MODEL_FILE.test(value)) continue;
      if (!info.has(node.class_type)) info.set(node.class_type, await localJson(`/object_info/${encodeURIComponent(node.class_type)}`));
      const spec = info.get(node.class_type)?.[node.class_type]?.input;
      const options = (spec?.required?.[field] ?? spec?.optional?.[field])?.[0];
      if (Array.isArray(options) && !options.includes(value)) {
        const alt = value.includes("2.3") ? value.replace("2.3", "2.5") : value.includes("2.5") ? value.replace("2.5", "2.3") : "";
        if (alt && options.includes(alt)) {
          node.inputs[field] = alt;
          if (node.class_type === "LoraLoaderModelOnly" && typeof node.inputs.strength_model === "number") {
            node.inputs.strength_model = alt.includes("2.5") ? 1 : 1.3;
          }
          continue;
        }
        missing.add(value);
      }
    }
  }
  return [...missing];
}

// Model family switch: two graphs are one family when they load a model file in common (the Qwen
// edits share the Qwen edit weights; the LTX takes share the LTX transformer). When the next graph
// shares none with the last, ComfyUI is told to unload, so the new family starts on an empty card.
// Graphs that name no model file (crop, tags, parts) leave the last family as it was.
let lastFamily: { workflow: string; models: Set<string> } | null = null;

function modelFiles(graph: Graph): Set<string> {
  const files = new Set<string>();
  for (const node of Object.values(graph))
    for (const value of Object.values(node.inputs ?? {})) if (typeof value === "string" && MODEL_FILE.test(value)) files.add(value);
  return files;
}

async function postFree(): Promise<void> {
  try {
    await fetch(`${process.env.COMFYUI_URL ?? "http://127.0.0.1:8188"}/free`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.warn(`[comfy] /free failed: ${(e as Error).message}`);
  }
}

async function freeOnFamilyChange(workflow: string, graph: Graph): Promise<void> {
  if (onCloud()) return;
  const models = modelFiles(graph);
  if (!models.size) return;
  const last = lastFamily;
  lastFamily = { workflow, models };
  if (!last || [...models].some((m) => last.models.has(m))) return;
  console.log(`[comfy] /free: ${last.workflow} -> ${workflow} (model family changed)`);
  await postFree();
}

// The last job the guard refused, for the Comfy status badge. On globalThis so the job runner and
// the page see the same one; cleared when the next job passes the guard.
export type VramRefusal = { workflow: string; peakGb: number; freeGb: number | null; missing: string[]; at: number };
const refusals = globalThis as { __niflVramRefusal?: VramRefusal | null };
export function lastVramRefusal(): VramRefusal | null {
  return refusals.__niflVramRefusal ?? null;
}

async function readCudaVram(): Promise<{ freeGb: number; totalGb: number } | null> {
  const dev = (await localJson("/system_stats"))?.devices?.find((d: { type?: string }) => d.type === "cuda") ?? null;
  if (!dev) return null;
  return {
    freeGb: ((dev.vram_free ?? 0) + (dev.torch_vram_free ?? 0)) / GB,
    totalGb: (dev.vram_total ?? 0) / GB,
  };
}

/** Throws when the workflow's peak does not fit the card's free VRAM, or a model it names is not installed. Local only. */
export async function checkVram(workflow: string, graph?: Graph, peakGb: number = vramPeak(workflow)): Promise<void> {
  if (onCloud()) return;
  const name = workflow.replace(/\.api\.json$/, "");
  const refuse = (freeGb: number | null, missing: string[], message: string) => {
    refusals.__niflVramRefusal = { workflow: name, peakGb, freeGb, missing, at: Date.now() };
    return new Error(message);
  };
  const gone = graph ? await missingModels(graph) : [];
  if (gone.length) throw refuse(null, gone, `${name} needs ${gone.join(", ")}, which is not installed in the local ComfyUI. Install it, or run on Comfy Cloud.`);
  let vram = await readCudaVram();
  if (!vram) return;
  if (peakGb > vram.freeGb) {
    // ComfyUI caches loaded weights (e.g. ~7.4 GB of LTX via comfy-aimdo) outside torch_vram_free,
    // and /free unloads them asynchronously on the prompt worker thread (~100-500ms). Ask ComfyUI
    // to unload cached models and poll up to 3s before declaring the card full.
    await postFree();
    for (let i = 0; i < 15 && vram && peakGb > vram.freeGb; i++) {
      await new Promise((r) => setTimeout(r, 200));
      vram = (await readCudaVram()) ?? vram;
    }
  }
  if (peakGb > vram.freeGb) {
    throw refuse(
      vram.freeGb,
      [],
      `${name} needs about ${peakGb.toFixed(1)} GB of VRAM but only ${vram.freeGb.toFixed(1)} GB is free (card ${vram.totalGb.toFixed(1)} GB). Not queued: close what is using the card, or free ComfyUI models, then try again.`,
    );
  }
  refusals.__niflVramRefusal = null;
}

// The graphs that paint a picture: their result is checked for noise or a flat frame and painted
// again with new seeds, up to PAINT_TRIES times. Qwen-Image-Edit 2511 on Comfy Cloud overflowed
// on some inputs and seeds (the troll's back view: 5 noise, the 6th clean); masks are not checked.
const PAINTS = /^(01_(edit|swap|change|remove|fill|brush|concept)|02_set_(paint|fill)|03_key_(detail|face))\.api\.json$/;
const PAINT_TRIES = 3;

export async function runWorkflow(spec: RunSpec): Promise<string[]> {
  if (!(spec.check ?? PAINTS.test(spec.workflow))) return runOnce(spec);
  for (let n = 1; ; n++) {
    const files = await runOnce(n === 1 ? spec : await reseeded(spec));
    const broken = await brokenOf(files);
    if (!broken) return files;
    if (n === PAINT_TRIES) throw new Error(`The picture came out as ${broken === "noise" ? "noise" : "one flat colour"} ${PAINT_TRIES} times (the model overflowed): change the words, then try again.`);
  }
}

// The same run with a new seed on every node that has one (set after the caller's, so it wins).
async function reseeded(spec: RunSpec): Promise<RunSpec> {
  const graph: Graph = spec.graph ? structuredClone(spec.graph) : JSON.parse(await readFile(path.join(/* turbopackIgnore: true */ WORKFLOWS, spec.workflow), "utf8"));
  spec.edit?.(graph);
  const seeds = Object.entries(graph).flatMap(([id, n]) => (["seed", "noise_seed"] as const).filter((k) => typeof n.inputs[k] === "number").map((k) => [id, k, Math.floor(Math.random() * 2 ** 31)] as [string, string, unknown]));
  return { ...spec, set: [...(spec.set ?? []), ...seeds] };
}

async function runOnce(spec: RunSpec): Promise<string[]> {
  const c = comfy();
  const graph: Graph = spec.graph ? structuredClone(spec.graph) : JSON.parse(await readFile(path.join(/* turbopackIgnore: true */ WORKFLOWS, spec.workflow), "utf8"));
  spec.edit?.(graph);
  const checked: Graph = structuredClone(graph);
  for (const [node, field, value] of spec.set ?? []) if (checked[node]) checked[node].inputs[field] = value;
  await freeOnFamilyChange(spec.workflow, checked); // before the VRAM check, so the last family's weights don't count as used
  await checkVram(spec.workflow, checked, spec.peakGb);
  for (const [id, node] of Object.entries(checked)) {
    if (graph[id]) graph[id].inputs = { ...graph[id].inputs, ...node.inputs };
  }
  const wf = c.workflows.fromJson(graph);
  for (const [node, field, value] of spec.set ?? []) wf.setInput(node, field, value);
  for (const [node, file] of spec.images ?? []) wf.setInput(node, "image", c.assets.fromFile(file));
  for (const [node, file] of spec.videos ?? []) wf.setInput(node, "file", c.assets.fromFile(file));

  const job = await c.submit(wf).catch((e: unknown) => {
    throw unreachable(e) ?? e;
  });
  await spec.onSubmit?.(job.id);
  await job.wait(spec.timeoutMs ?? 15 * 60_000);
  if (job.status !== "succeeded") throw new Error(job.status === "canceled" ? "cancelled" : `ComfyUI job ${job.status}`);
  await mkdir(spec.outDir, { recursive: true });
  const files: string[] = [];
  for (const [i, out] of job.getOutputs(spec.output).entries()) {
    const file = path.join(/* turbopackIgnore: true */ spec.outDir, `${String(i).padStart(2, "0")}.${spec.ext ?? "png"}`);
    await out.toFile(file);
    files.push(file);
  }
  if (!files.length) files.push(...(await fromHistory(job.id, spec)));
  return files;
}

// A model that overflows returns noise or a black frame as a normal success; kept, it became the
// sheet's front face and every take was matched to it (troll project, 2026-11-02).
const run = promisify(execFile);
const BROKEN_PICTURE = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "broken_picture.py");
async function brokenOf(files: string[]): Promise<"noise" | "flat" | null> {
  for (const file of files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f))) {
    const { stdout } = await run(PYTHON, ["-I", BROKEN_PICTURE, file]);
    const { broken } = JSON.parse(stdout) as { broken: "noise" | "flat" | null };
    if (broken) return broken;
  }
  return null;
}

// SaveGLB writes under a "3d" key, which the SDK's outputs leave out. ComfyUI's own history
// has it (the proxy's job id is ComfyUI's prompt id), so those files are fetched from there.
// On Comfy Cloud the same history and files sit behind /api/history_v2 and /api/view.
async function fromHistory(jobId: string, spec: RunSpec): Promise<string[]> {
  const cloud = onCloud();
  const base = cloud ? `${CLOUD}/api` : (process.env.COMFYUI_URL ?? "http://127.0.0.1:8188");
  const res = await fetch(`${base}/${cloud ? "history_v2" : "history"}/${jobId}`, { headers: auth(), cache: "no-store" });
  if (!res.ok) throw new Error(`ComfyUI history ${jobId}: ${res.status}`);
  const history = await res.json();
  const entry = history[jobId] ?? history;
  const outputs: Record<string, { filename: string; subfolder: string; type: string }[]> = entry?.outputs?.[spec.output] ?? {};
  const files: string[] = [];
  for (const item of Object.values(outputs).flat()) {
    if (!item?.filename) continue;
    const res = await fetch(`${base}/view?${new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: item.type })}`, { headers: auth() });
    if (!res.ok) throw new Error(`ComfyUI output ${item.filename}: ${res.status}`);
    const file = path.join(/* turbopackIgnore: true */ spec.outDir, `${String(files.length).padStart(2, "0")}.${spec.ext ?? "png"}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    files.push(file);
  }
  return files;
}

// A graph whose output node saves text (SaveText, .txt): the text it wrote, trimmed.
export async function runText(spec: Omit<RunSpec, "ext">): Promise<string> {
  const [file] = await runWorkflow({ ...spec, ext: "txt" });
  if (!file) throw new Error("ComfyUI returned no text.");
  return (await readFile(file, "utf8")).trim();
}

export async function cancelComfyJob(comfyJobId: string) {
  const job = await comfy().jobs.get(comfyJobId);
  await job.cancel();
}

// A refused or dropped connection says only "fetch failed": say what is down and how to start it.
const OFFLINE = "Can't reach ComfyUI: start the Comfy proxy (mw serve start comfy-proxy) and ComfyUI, then try again.";
function unreachable(e: unknown): Error | null {
  const err = e as { message?: string; cause?: { code?: string } };
  const down = err?.message === "fetch failed" || ["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"].includes(err?.cause?.code ?? "");
  return down ? new Error(onCloud() ? "Can't reach Comfy Cloud: check the network, then try again." : OFFLINE) : null;
}

// Is the Comfy API v2 surface answering (and taking our key)? For the status badge; never throws.
export async function comfyHealth(): Promise<boolean> {
  try {
    // Cloud has no /api/v2/health; /api/user answers 200 only for a good key.
    const url = onCloud() ? `${CLOUD}/api/user` : `${comfyBase()}/api/v2/health`;
    const res = await fetch(url, { headers: auth(), signal: AbortSignal.timeout(onCloud() ? 4000 : 1500), cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}
