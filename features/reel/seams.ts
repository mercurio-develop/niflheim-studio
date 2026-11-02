import { seamKey, type Join, type Seam } from "@/lib/store";

// The seams a reel needs: one per seam join, keyed by the two clips it bridges (each clip is a
// take's video as the reel plays it). render: no seam for that pair yet; reuse: made before.
// A new pick in one shot changes its clip, so only the seams on either side of it render again.
export type SeamNeed = { at: number; a: string; b: string; key: string; render: boolean };

export function seamPlan(clips: { shot: string; video: string }[], joins: Join[], seams: Record<string, Seam> = {}): SeamNeed[] {
  return clips.slice(1).flatMap((c, i) => {
    if (joins[i] !== "seam") return [];
    const a = clips[i].video;
    const key = seamKey(a, c.video);
    return [{ at: i, a, b: c.video, key, render: !seams[key] }];
  });
}
