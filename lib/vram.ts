// Peak VRAM per workflows/*.api.json on the local 16 GB card, in GB.
// Measured with scripts/measure_vram.py (nvidia-smi sampled during a real run,
// /free before each); the table is in workflows/README.md.
// A workflow missing from PEAK_GB is a type error: PEAK_GB is a Record over every name.

export const WORKFLOW_NAMES = [
  "01_concept",
  "01_edit",
  "01_brush",
  "01_fill",
  "01_remove",
  "01_swap",
  "01_change",
  "01_parts",
  "01_tags",
  "02_turnaround_mesh",
  "02_cutout",
  "02_moge",
  "02_asset_crop",
  "02_set_paint",
  "02_set_fill",
  "03_shot",
  "03_shot_layout",
  "03_key_caption",
  "03_key_detail",
  "03_key_face",
  "04_effect_night",
  "04_effect_refine",
] as const;

export type WorkflowName = (typeof WORKFLOW_NAMES)[number];

export const PEAK_GB: Record<WorkflowName, number> = {
  "01_concept": 12.24,
  "01_edit": 12.87,
  "01_brush": 12.76,
  "01_fill": 12.98,
  "01_remove": 12.56,
  "01_swap": 12.73,
  "01_change": 12.71,
  "01_parts": 4.24,
  "01_tags": 1.01,
  "02_turnaround_mesh": 5.5,
  "02_cutout": 1.62,
  "02_moge": 0.9,
  "02_asset_crop": 0, // CPU crop, no model loaded
  "02_set_paint": 13.82,
  "02_set_fill": 13.58,
  // The HD pass (1536x896) peaked the same on the card: the 22B model offloads either way (14_polishing/output/hd-shot).
  "03_shot": 13.77,
  "03_shot_layout": 13.95,
  "03_key_caption": 1.75,
  "03_key_detail": 13.85,
  "03_key_face": 13.23,
  // Not measured: the LoRA is not installed locally. Estimates, not readings:
  // the LTX-2.5 layout peak, and the same at 1536x896 capped under the card.
  "04_effect_night": 13.95,
  "04_effect_refine": 15.5,
};

/** Workflows whose peak is an estimate because the graph cannot run locally yet. */
export const UNMEASURED: ReadonlySet<WorkflowName> = new Set(["04_effect_night", "04_effect_refine"]);

/** Peak GB for a workflow file name ("01_concept.api.json") or bare name. Throws on an unknown one. */
export function peakGb(workflow: string): number {
  const name = workflow.replace(/\.api\.json$/, "") as WorkflowName;
  const peak = PEAK_GB[name];
  if (peak === undefined) throw new Error(`no VRAM peak recorded for workflow "${workflow}" (add it to lib/vram.ts)`);
  return peak;
}
