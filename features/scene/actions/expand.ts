"use server";

import path from "node:path";
import { rm } from "node:fs/promises";
import { z } from "zod";
import { cancelComfyJob, runText } from "@/lib/comfy";
import { LLM_OUTPUT, LLM_PEAK_GB, LLM_WORKFLOW, llmGraph } from "@/lib/llm-workflow";
import { getProject, projectDir } from "@/lib/store";
import { StyleId } from "@/features/character/schemas";
import { composeSetPrompt } from "@/features/scene/prompt";

// ---- Expand a short place idea into a full set prompt with the text graph (lib/llm-workflow.ts).
// The answer only fills the set prompt box: nothing is saved to the project, and a failure or a
// timeout returns a short message so the box keeps what the user typed.

const TIMEOUT_MS = 90_000; // ~22 s warm, ~29 s cold on the local card

// Written to the stage contract in features/scene/prompt.ts; it describes only the place, since
// composeSetPrompt adds the style and the eye-level framing (docs/decisions/0001-llm-on-comfy.md).
// The open floor down the middle and "never from above" come from a first framing pass (raw runs in
// output/shots/expand-set-prompt/depth/): the usable floor grew with an open middle ground, and high
// or isometric views shrank the stage into a miniature. The full study is 12_stage_editor/depth-friendly-sets.
const SYSTEM = `You write set descriptions for a film's empty stage. The user gives a short place idea. Expand it into one paragraph (70 to 110 words) describing only the place, in this order:
1. The ground: a wide, open, level floor that starts right in front of the viewer and runs unbroken into the middle distance, wide even on a path or in a forest; what it is made of and its texture up close (stones, cracks, puddles, planks, plants, whatever belongs here).
2. The near sides: something solid framing the left and right close to the eye.
3. The middle ground: solid shapes of everyday human size along the sides (doors, crates, benches, railings, lamps, whatever belongs here), leaving the ground clear down the middle.
4. The far background fading into haze or atmosphere.
5. The light and weather: the time of day and weather the user gave, unchanged (dusk is dusk, dark is dark, rain is rain); if they gave none, pick one that suits the place. Describe it, never repeat these instructions.
6. Materials and colours of the main surfaces.
Rules: the place is completely deserted. Never mention any person, figure, animal, character, crowd or vehicle with a driver. Do not name a camera, lens, shot type or art style, and never describe the place from above, as a map or as a miniature. Walls and signs are blank, with no readable text. Keep every element the user named. Plain natural English, no lists, no headings, no quotes, no preface. Output only the paragraph.`;

const Input = z.object({
  projectId: z.string().min(1),
  text: z.string().trim().min(3, "Type a few words about the place first.").max(400, "That is already long; edit it directly."),
  style: StyleId,
});

export type ExpandResult = { ok: true; text: string } | { ok: false; error: string };

// The paragraph alone: no preface ("Here is…:"), quotes or line breaks; a sentence that still
// names a figure (composeSetPrompt would drop it) is left out, so the set stays empty.
function tidy(raw: string, style: string): string {
  let t = raw.replace(/^\s*(here(?:'s| is)[^:\n]*:|sure[^:\n]*:)\s*/i, "").replace(/\s+/g, " ").trim();
  t = t.replace(/^["“']+|["”']+$/g, "").trim();
  const sentences = t.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [t];
  return sentences
    .map((s) => s.trim())
    .filter((s) => s && !composeSetPrompt(s, style).dropped.length)
    .join(" ");
}

// The LLM sometimes drops the user's light or weather ("rainy harbour at night" came back with
// rain but no night, and painted a grey day): then their own words lead the paragraph, so
// composeSetPrompt still says the mood twice.
function keepMood(short: string, expanded: string, style: string): string {
  const both = `${short[0].toUpperCase()}${short.slice(1).replace(/[.\s]+$/, "")}. ${expanded}`;
  return composeSetPrompt(both, style).mood === composeSetPrompt(expanded, style).mood ? expanded : both;
}

export async function expandSetPrompt(projectId: string, text: string, style: string): Promise<ExpandResult> {
  const input = Input.safeParse({ projectId, text, style });
  if (!input.success) return { ok: false, error: input.error.issues[0]?.message ?? "Can't expand that." };
  const { text: short } = input.data;
  if (!(await getProject(projectId))) return { ok: false, error: "Project not found." };

  const outDir = path.join(projectDir(projectId), "set", "expand", Date.now().toString(36));
  let comfyJob: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
  });
  try {
    const raw = await Promise.race([
      runText({
        workflow: LLM_WORKFLOW,
        graph: llmGraph(SYSTEM, short, { prefix: "nifl/expand" }),
        peakGb: LLM_PEAK_GB,
        output: LLM_OUTPUT,
        outDir,
        timeoutMs: TIMEOUT_MS,
        onSubmit: (id) => (comfyJob = id),
      }),
      timeout,
    ]);
    const expanded = tidy(raw, input.data.style);
    if (expanded.split(/\s+/).length <= short.split(/\s+/).length) return { ok: false, error: "The writer gave nothing longer back; try again." };
    return { ok: true, text: keepMood(short, expanded, input.data.style) };
  } catch (e) {
    const message = (e as Error).message ?? "";
    if (message === "timeout") {
      if (comfyJob) await cancelComfyJob(comfyJob).catch(() => {});
      return { ok: false, error: "Expanding took too long; try again." };
    }
    console.warn(`[expand] ${message}`);
    return { ok: false, error: /^Can't reach|VRAM|not installed/.test(message) ? message : "Couldn't expand the place; try again." };
  } finally {
    clearTimeout(timer);
    await rm(outDir, { recursive: true, force: true }).catch(() => {});
  }
}
