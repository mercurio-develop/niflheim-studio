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
const SYSTEM = `You write set descriptions for a film's empty stage. The user gives a short place idea. Expand it into one paragraph (70 to 110 words) describing only the place, in this order:
1. The ground right in front of the viewer: what it is made of and its texture up close (stones, cracks, puddles, planks, plants, whatever belongs here), continuous and walkable.
2. The near sides: something solid framing the left and right close to the eye.
3. The middle ground: solid shapes of everyday human size to walk past (doors, crates, benches, railings, lamps, whatever belongs here).
4. The far background fading into haze or atmosphere.
5. The light and weather: keep exactly what the user asked for (night stays night, rain stays rain); if they asked for none, pick one that suits the place.
6. Materials and colours of the main surfaces.
Rules: the place is completely deserted. Never mention any person, figure, animal, character, crowd or vehicle with a driver. Do not name a camera, lens, shot type or art style. Walls and signs are blank, with no readable text. Keep every element the user named. Plain natural English, no lists, no headings, no quotes, no preface. Output only the paragraph.`;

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
    return { ok: true, text: expanded };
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
