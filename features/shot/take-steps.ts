import path from "node:path";
import { frameCount } from "@/lib/camera";
import { characterImage, sceneKey } from "@/lib/progress";
import { charKey, type Project } from "@/lib/store";
import { clipCurrent, keysProblem, suggestedKind } from "./state";

// How the next take of the active shot is made, step by step, as Film shows it (TakeSteps). A
// camera take: Key 1 painted from the stage, the camera move rendered as a clay clip, then LTX-2.5
// from Key 1 with the clip guiding every frame (Layout-to-Render), then each take checked and the
// steadiest picked. A character take: the sheet (Ingredients), Key 1 when the take starts from it,
// then the take and the check. Plain data, built on the server from project.json.
export type TakeStepState = "done" | "stale" | "running" | "todo";
// seeded: Key 1 is the last frame of the shot this one continues, not painted from the stage.
export type TakeStep = { id: string; title: string; what: string; state: TakeStepState; detail?: string; image?: string; video?: string; seeded?: boolean };

export function takeSteps(p: Project): TakeStep[] {
  const kind = p.shot?.kind ?? suggestedKind(p);
  const k = p.keyframes;
  const jobs = p.jobs;
  const run = (key: string) => (jobs[key]?.status === "running" ? jobs[key].detail ?? "Working" : undefined);
  const length = k?.full !== undefined ? k.frames.at(-1)! + 1 : p.camera ? frameCount(p.camera.seconds) : 97;
  const key1 = k?.keys[0] ?? p.seededFrom?.frame ?? undefined;
  const keyRun = run("keyframes");
  const keyStep: TakeStep = {
    id: "key1",
    title: "Key 1",
    what: p.seededFrom ? "The last frame of the shot before" : k?.source === "upload" ? "Frame 0 of your video, painted" : "The stage at frame 0, painted",
    // A key 1 carried over from the shot before is ready as it is (keyframes.ts uses it unpainted).
    state: keyRun ? "running" : !key1 ? "todo" : p.seededFrom && !k?.keys[0] ? "done" : keysProblem(p, [0]) ? "stale" : "done",
    detail: keyRun,
    image: key1 ?? k?.raw[0],
    seeded: !!p.seededFrom,
  };
  const takes = p.shot?.takes ?? [];
  const last = takes.at(-1);
  const shotRun = run("shot");
  const picked = p.shot?.picked !== undefined ? takes[p.shot.picked] : undefined;
  const takeStep: TakeStep = {
    id: "take",
    title: "Take",
    what: kind === "character" ? "LTX-2.5, 121 frames (5 s) from the sheet" : `LTX-2.5, ${length} frames (${Math.round(((length - 1) / 24) * 10) / 10} s)`,
    state: shotRun ? "running" : last ? "done" : "todo",
    detail: shotRun,
    image: last?.strip,
    video: last?.video,
  };
  const checkStep: TakeStep = {
    id: "check",
    title: "Check",
    what: "Each take is scored (travel, pop-ins); the steadiest is picked",
    state: picked ? "done" : "todo",
    detail: picked?.score ? `Take ${takes.indexOf(picked) + 1}: ${picked.score.popins} pop-ins, travel ${Math.round(picked.score.travel)} px` : undefined,
    image: picked?.strip,
  };
  if (kind === "character") {
    const sheet = p.sheet;
    const sheetRun = run("shotsheet") ?? run(charKey("c1", "sheet"));
    const sheetStep: TakeStep = {
      id: "sheet",
      title: "Sheet",
      what: "Faces, props and every side (Ingredients)",
      state: sheetRun ? "running" : !sheet?.drawn ? "todo" : sheet.source && sheet.source !== characterImage(p) ? "stale" : "done",
      detail: sheetRun,
      image: p.shot?.sheet?.drawn ?? sheet?.drawn,
    };
    return [sheetStep, keyStep, takeStep, checkStep];
  }
  const clip = p.layout;
  const clayRun = run("layout");
  const clayCurrent = clipCurrent(clip, length, sceneKey(p));
  const clayStep: TakeStep = {
    id: "clay",
    title: "Camera move",
    what: clip?.source === "upload" ? "Your greybox video: it moves the camera and everyone in it" : "Every frame of the move from the grey stage (the clay clip)",
    state: clayRun ? "running" : !clip ? "todo" : clayCurrent ? "done" : "stale",
    detail: clayRun ?? (clip ? `${clip.source === "upload" ? "Imported · " : ""}${clip.frames} frames` : "Recorded when you make the take"),
    image: clip ? path.join(path.dirname(clip.clip), `${String(Math.floor(clip.frames / 2)).padStart(3, "0")}.jpg`) : undefined,
    video: clip?.clip,
  };
  return [keyStep, clayStep, takeStep, checkStep];
}
