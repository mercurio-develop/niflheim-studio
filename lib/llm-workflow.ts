import type { Graph } from "./comfy";

// The text graph (docs/decisions/0001-llm-on-comfy.md): ComfyUI's own TextGenerate on the
// open-weights Gemma 4 E2B encoder, a system prompt from a string node (force-input, applied
// only with use_default_template), and SaveText so the answer comes back as a .txt output.

export const LLM_WORKFLOW = "llm_text";
export const LLM_OUTPUT = "4";
export const LLM_PEAK_GB = 7; // ~6.5 GB measured on the card after a run
const ENCODER = "gemma4_e2b_it_int8_convrot.safetensors";

export type LlmOptions = { maxLength?: number; temperature?: number; seed?: number; prefix?: string };

export function llmGraph(system: string, user: string, o: LlmOptions = {}): Graph {
  return {
    "1": { class_type: "CLIPLoader", inputs: { clip_name: ENCODER, type: "stable_diffusion" } },
    "2": { class_type: "PrimitiveStringMultiline", inputs: { value: system } },
    "3": {
      class_type: "TextGenerate",
      inputs: {
        clip: ["1", 0],
        prompt: user,
        max_length: o.maxLength ?? 220,
        // sampling_mode is a DynamicCombo: its sub-inputs are flat "sampling_mode.<name>" keys
        sampling_mode: "on",
        "sampling_mode.temperature": o.temperature ?? 0.7,
        "sampling_mode.top_k": 64,
        "sampling_mode.top_p": 0.95,
        "sampling_mode.min_p": 0.05,
        "sampling_mode.repetition_penalty": 1.05,
        "sampling_mode.seed": o.seed ?? Math.floor(Math.random() * 2 ** 31),
        thinking: false,
        use_default_template: true,
        system_prompt: ["2", 0],
      },
    },
    [LLM_OUTPUT]: { class_type: "SaveText", inputs: { text: ["3", 0], filename_prefix: o.prefix ?? "nifl/llm", format: "txt" } },
  };
}
