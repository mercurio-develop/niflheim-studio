import type { ShotKind } from "@/lib/store";

// The Show me tour of each step of How do you want to make the take: which part of Film to ring
// (its data-tour id) and what to say there. `view`: what Film shows first (the 3D stage, or the
// takes in the right rail) so the target is on screen.
export type TourScript = { target: string; title: string; body: string; view?: "stage" | "takes" }[];

const KEY_CAMERA: TourScript = [
  { target: "stage-viewer", view: "stage", title: "Frame the shot", body: "This is your stage in 3D. Drag to look around; what you see here is what Key 1 is painted from." },
  { target: "camera-more", view: "stage", title: "Framing and the move", body: "Camera opens its settings: who it is aimed at, the framing (Long, Mid, Close-up), the height and the move." },
  { target: "who", title: "Who is in the shot", body: "Each chip is someone or something on the stage. Untick one to leave them out of the key and the take." },
  { target: "step-key1", title: "Paint key 1", body: "Draws the stage at frame 0 and paints it in your style, about 2 minutes. Paint again whenever the framing or who is in it changes." },
  { target: "key-strip", title: "Change a key", body: "Under the stage: Repaint (the dice) paints a key again, Replace puts your own picture or another shot's last frame in it, Swap trades the first and last key." },
];

const MOVE: TourScript = [
  { target: "camera-move", view: "stage", title: "Pick a move", body: "A preset sets the framing and the move in one click; By hand lets you drag the camera path from above." },
  { target: "camera-length", view: "stage", title: "How long", body: "Up to 5 seconds: longer takes drift. A longer moment is two shots." },
  { target: "camera-play", view: "stage", title: "Play it", body: "Flies the camera along the move so you can check it before recording." },
  { target: "camera-more", view: "stage", title: "Moments", body: "Under Camera, moments put the character somewhere else or in another pose along the move." },
  { target: "step-clay", title: "Record the move", body: "Renders every frame of the move from the grey stage (the clay clip). The take follows it frame by frame." },
];

const END: TourScript = [
  { target: "end-on-key", title: "End on the last key", body: "Ticked, the take lands on the painted last key instead of only following the move." },
  { target: "step-end", title: "Paint the last key", body: "Paints the stage at the last frame. Replace or Swap on the key strip work here too." },
];

const SHEET: TourScript = [
  { target: "step-sheet", title: "The character's sheet", body: "Faces, props and every side of the character on one picture. A character take holds them to it, so they stay the same person. It is made on Character, in the Sheet section." },
];

const KEY_CHARACTER: TourScript = [
  { target: "from-key", title: "Start from Key 1", body: "Ticked, the take starts on Key 1: where they stand and how the place looks. Unticked, it comes from the sheet alone." },
  { target: "step-key1", title: "Paint key 1", body: "Draws the stage at frame 0 and paints it, with the character's face matched to the sheet." },
];

const TAKE: TourScript = [
  { target: "what-happens", title: "What happens", body: "One sentence of what they do. @ names someone or something on the stage." },
  { target: "who", title: "Who and what they say", body: "Who is in the shot, the size, the camera and Says: a line they speak, voiced in the take." },
  { target: "shoot-bar", title: "How many takes", body: "Each take is a new try with the same setup. Draft makes a quick small one to check the move first." },
  { target: "step-take", title: "Shot", body: "LTX-2.5 makes the takes, about 45 seconds each. They land in the takes on the right." },
];

const CHECK: TourScript = [
  { target: "takes-rail", view: "takes", title: "The takes", body: "Every take is kept and scored: how far the camera travelled and how many frames popped. The steadiest is picked for you." },
  { target: "take-choose", view: "takes", title: "Choose", body: "Choose puts the take in the reel, and the next shot can start on its last frame." },
];

export function tourFor(step: string, kind: ShotKind): TourScript {
  if (step === "key1") return kind === "camera" ? KEY_CAMERA : KEY_CHARACTER;
  if (step === "clay") return MOVE;
  if (step === "end") return END;
  if (step === "sheet") return SHEET;
  if (step === "take") return TAKE;
  if (step === "check") return CHECK;
  return [];
}
