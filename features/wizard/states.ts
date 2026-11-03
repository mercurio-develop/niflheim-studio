import { reelKey } from "@/features/reel/reel-key";
import { stepStates, type StepState } from "@/lib/progress";
import type { StepSlug } from "@/lib/steps";
import type { Project } from "@/lib/store";

// The step rail's dots: Character, Scene and Shot from lib/progress, and Reel here, on the server:
// done when the reel was exported from today's clips and joins, stale when they changed since.
export function wizardStates(p: Project): Partial<Record<StepSlug, StepState>> {
  const exp = p.reel?.export;
  return { ...stepStates(p), export: !exp ? "todo" : exp.key === reelKey(p) ? "done" : "stale" };
}
