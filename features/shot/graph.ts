// The shot graph (workflows/03_shot.api.json) guides LTX-2.5 at its first and last frame; a key
// in between gets its own guide, chained between the two, so the move stays one continuous take
// (04_shot proof 2: guides at 0, 32, 64, 96 at 0.7, 0.5, 0.5, 0.7). Length is the move's 8n+1.

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } }>;

// The graph's negative prompt. At CFG 1 (the distilled model) it changes nothing (04_shot ACCEPT
// proof 3); it is kept so a later non-distilled graph has one.
export const DEFAULT_NEGATIVE = "Jitter, warping face, morphing limbs, flickering textures, blurry, changing art style, extra limbs. Cut, scene change, jump cut, static camera.";

export const END_STRENGTH = 0.7;
// LTXVPreprocess's img_compression makes a still look like a video frame (18 in both take graphs).
// A chained shot's Key 1 is a frame of the take before, already an LTX frame: compressing it again
// only added drift at the cut (the next take's frame 0 was 5.5 off the seed, 2026-11-03).
export const SEEDED_COMPRESSION = 0;
export const MIDDLE_STRENGTH = 0.5;
// The last key held more loosely when the character ends in another pose than they start in, so
// LTX has room to move into it instead of snapping at the end (decision 0013).
export const END_NEW_POSE_STRENGTH = 0.45;
const GUIDE_FIRST = "31";
const GUIDE_LAST = "32";

// Nodes 200+ hold the middle keys: LoadImage, ImageScale, LTXVPreprocess and LTXVAddGuide each.
export const middleImageNode = (i: number) => String(200 + i * 4);

export function shapeShot(g: Graph, frames: number[], length: number, endStrength = END_STRENGTH) {
  g["30"].inputs.length = length;
  g["33"].inputs.frames_number = length;
  g[GUIDE_FIRST].inputs.strength = END_STRENGTH;
  g[GUIDE_LAST].inputs.strength = endStrength;
  let prev = GUIDE_FIRST;
  frames.slice(1, -1).forEach((frame, i) => {
    const [load, scale, prep, guide] = [0, 1, 2, 3].map((d) => String(200 + i * 4 + d));
    g[load] = { class_type: "LoadImage", inputs: { image: "key.png" }, _meta: { title: `Key at frame ${frame}` } };
    g[scale] = { class_type: "ImageScale", inputs: { ...(g["3"].inputs as object), image: [load, 0] } };
    g[prep] = { class_type: "LTXVPreprocess", inputs: { ...(g["5"].inputs as object), image: [scale, 0] } };
    g[guide] = {
      class_type: "LTXVAddGuide",
      inputs: { positive: [prev, 0], negative: [prev, 1], vae: ["11", 0], latent: [prev, 2], image: [prep, 0], frame_idx: frame, strength: MIDDLE_STRENGTH },
      _meta: { title: `Guide: frame ${frame}` },
    };
    prev = guide;
  });
  g[GUIDE_LAST].inputs = { ...g[GUIDE_LAST].inputs, positive: [prev, 0], negative: [prev, 1], latent: [prev, 2] };
  hdPass(g);
}

// The HD pass, Lightricks' two-stage distilled graph: the take's latent upscaled 2x
// (LTXVLatentUpsampler) and sampled again for the last 3 steps at 1536x896. The keyframe guides go
// in again at that size, or the keys stop holding (output/hd-shot: frame 0 became another troll);
// the sheet's IC-LoRA guide does not, as in Lightricks' IC-LoRA two-stage graphs, and stage 2 runs
// the plain model. A take with no keyframe guide stays one stage: nothing would hold it. Rebuilt
// from the guides on every call, so each edit that changes them ends with it; halveGraph (a
// draft) takes it out. Nodes 600-799.
export const HD_UPSCALER = "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors";
const HD_SIGMAS = "0.909375, 0.725, 0.421875, 0.0";
const isHd = (n: string) => Number(n) >= 600 && Number(n) < 800;
type Link = [string, number];

function dropHd(g: Graph) {
  for (const n of Object.keys(g)) if (isHd(n)) delete g[n];
  g["52"].inputs.samples = ["51", 2];
  g["53"].inputs.samples = ["50", 1];
}

export function hdPass(g: Graph) {
  dropHd(g);
  // The keyframe guides, first to last, walking back from the crop's conditioning.
  const guides: string[] = [];
  for (let at = (g["51"].inputs.positive as Link)[0]; g[at]?.class_type === "LTXVAddGuide"; at = (g[at].inputs.positive as Link)[0]) {
    const prep = g[(g[at].inputs.image as Link)[0]];
    if (!g[at].inputs.iclora_parameters && prep?.class_type === "LTXVPreprocess" && g[(prep.inputs.image as Link)[0]]?.class_type === "ImageScale") guides.unshift(at);
  }
  if (!guides.length) return;
  g["600"] = { class_type: "LatentUpscaleModelLoader", inputs: { model_name: HD_UPSCALER }, _meta: { title: "HD: upscaler" } };
  g["601"] = { class_type: "LTXVLatentUpsampler", inputs: { samples: ["51", 2], upscale_model: ["600", 0], vae: ["11", 0] }, _meta: { title: "HD: latent x2" } };
  let pos: Link = ["51", 0], neg: Link = ["51", 1], lat: Link = ["601", 0];
  guides.forEach((at, i) => {
    const prep = g[(g[at].inputs.image as Link)[0]];
    const scale = g[(prep.inputs.image as Link)[0]];
    const [s, p, a] = [0, 1, 2].map((d) => String(700 + i * 3 + d));
    g[s] = { class_type: "ImageScale", inputs: { ...scale.inputs, width: (scale.inputs.width as number) * 2, height: (scale.inputs.height as number) * 2 } };
    g[p] = { class_type: "LTXVPreprocess", inputs: { ...prep.inputs, image: [s, 0] } };
    g[a] = { class_type: "LTXVAddGuide", inputs: { ...g[at].inputs, positive: pos, negative: neg, latent: lat, image: [p, 0] }, _meta: { title: `HD guide: frame ${g[at].inputs.frame_idx}` } };
    [pos, neg, lat] = [[a, 0], [a, 1], [a, 2]];
  });
  g["602"] = { class_type: "LTXVConcatAVLatent", inputs: { video_latent: lat, audio_latent: ["50", 1] } };
  g["603"] = { class_type: "LTXVDualCFGGuider", inputs: { ...g["41"].inputs, model: ["10", 0], positive: pos, negative: neg } };
  g["604"] = { class_type: "ManualSigmas", inputs: { sigmas: HD_SIGMAS } };
  g["605"] = { class_type: "SamplerCustomAdvanced", inputs: { noise: ["40", 0], guider: ["603", 0], sampler: ["42", 0], sigmas: ["604", 0], latent_image: ["602", 0] }, _meta: { title: "HD: 3 steps" } };
  g["606"] = { class_type: "LTXVSeparateAVLatent", inputs: { av_latent: ["605", 1] } };
  g["607"] = { class_type: "LTXVCropGuides", inputs: { positive: pos, negative: neg, latent: ["606", 0] } };
  g["52"].inputs.samples = ["607", 2];
  g["53"].inputs.samples = ["606", 1];
}

// The Layout-to-Render graph (03_shot_layout) with the keyframes added as guides on top of the
// clay clip, chained after its first-key reference (node 31): the guided arm of a layout pair.
export const keyImageNode = (i: number) => String(300 + i * 4);
export function addKeyGuides(g: Graph, frames: number[], length: number) {
  g["30"].inputs.length = length;
  g["33"].inputs.frames_number = length;
  let prev = "31";
  frames.forEach((frame, i) => {
    const [load, scale, prep, guide] = [0, 1, 2, 3].map((d) => String(300 + i * 4 + d));
    const edge = i === 0 || i === frames.length - 1;
    g[load] = { class_type: "LoadImage", inputs: { image: "key.png" }, _meta: { title: `Key at frame ${frame}` } };
    g[scale] = { class_type: "ImageScale", inputs: { ...(g["3"].inputs as object), image: [load, 0] } };
    g[prep] = { class_type: "LTXVPreprocess", inputs: { ...(g["5"].inputs as object), image: [scale, 0] } };
    g[guide] = {
      class_type: "LTXVAddGuide",
      inputs: { positive: [prev, 0], negative: [prev, 1], vae: ["11", 0], latent: [prev, 2], image: [prep, 0], frame_idx: frame, strength: edge ? END_STRENGTH : MIDDLE_STRENGTH },
      _meta: { title: `Guide: frame ${frame}` },
    };
    prev = guide;
  });
  g["34"].inputs.video_latent = [prev, 2];
  for (const n of ["41", "51"]) g[n].inputs = { ...g[n].inputs, positive: [prev, 0], negative: [prev, 1] };
}

// The shot graph (03_shot) with no guide at all: the empty video latent goes to the sampler as
// it is and the move is only what the prompt says. The words-only arm of a layout pair.
export function wordsOnly(g: Graph, length: number) {
  g["30"].inputs.length = length;
  g["33"].inputs.frames_number = length;
  for (const n of ["1", "2", "3", "4", "5", "6", "31", "32"]) delete g[n];
  g["34"].inputs.video_latent = ["30", 0];
  for (const n of ["41", "51"]) g[n].inputs = { ...g[n].inputs, positive: ["22", 0], negative: ["22", 1] };
}

// A draft take: half the size (384x224, still multiples of 32) and about half the frames (still
// 8n+1), with the take's seed and prompt, to see it before spending the full render (768x448, then 1536x896 in the HD pass).
export const draftLength = (length: number) => Math.max(9, 8 * Math.round((length - 1) / 16) + 1);
// A key's frame in the draft: the same moment of the move, the move squeezed into fewer frames.
export const draftFrame = (frame: number, length: number, draft: number) => Math.round((frame * (draft - 1)) / (length - 1));
export function halveGraph(g: Graph) {
  dropHd(g);
  for (const n of Object.values(g)) {
    if ((n.class_type === "ImageScale" || n.class_type === "EmptyLTXVLatentVideo") && typeof n.inputs.width === "number" && typeof n.inputs.height === "number") {
      n.inputs.width = n.inputs.width / 2;
      n.inputs.height = n.inputs.height / 2;
    }
  }
}
