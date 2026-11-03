import { reelClips } from "./clips";
import { clipVideo } from "./effects";
import { allShots, reelTake, type Project } from "@/lib/store";

// What the reel is cut from today: each shot's picked take as the reel plays it (its effect, when
// one is used; drafts never play) and every join (one nobody chose is a fade). An export with
// another key is out of date. Shared by exportReel, the reel page and the step rail's Reel dot.
// Server only (effects.ts reads the disk).
export function reelCut(p: Project) {
  const shots = allShots(p);
  const clips = reelClips(p).filter((c) => reelTake(shots.find((s) => s.id === c.shot)?.shot)).map((c) => ({ ...c, video: clipVideo(p.id, c.video) }));
  const joins = clips.slice(1).map((_, i) => p.reel?.joins[i] ?? "fade");
  return { clips, joins, key: JSON.stringify({ clips: clips.map((c) => c.video), joins }) };
}
export const reelKey = (p: Project) => reelCut(p).key;
