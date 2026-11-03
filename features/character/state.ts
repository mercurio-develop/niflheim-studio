import type { SectionState } from "@/components/section-nav";
import { viewsFor } from "@/lib/progress";
import { charOf, type Job, type Project } from "@/lib/store";

// How far each Character section got, for the section nav's checks, and its job: running while
// one of its jobs runs, waiting while one waits its turn (lib/jobs.ts queueJob). jobs: this
// character's jobs under their plain keys (character-step.tsx jobsOf).
const SECTION_JOBS: Record<string, (k: string) => boolean> = {
  concept: (k) => k === "concepts",
  edit: (k) => ["mask", "brush", "swap", "restyle"].includes(k),
  turnaround: (k) => k === "turnaround" || k === "replicate" || k.startsWith("view:"),
  sheet: (k) => k === "sheet" || k === "assets" || k.startsWith("asset:"),
  poses: (k) => k.startsWith("pose:"),
  model: (k) => k === "mesh",
};

export function sectionStates(p: Project, cid: string, jobs: Record<string, Job>): Record<string, { state: SectionState; detail?: string }> {
  const d = charOf(p, cid);
  const c = d.character;
  const image = c.current === null ? null : c.versions[c.current].image;
  const t = d.turnaround;
  const viewsDone = !!image && !!t && t.source === image && viewsFor(t.options).every((v) => t.views[v.id]?.versions.length);
  const poses = d.poses ?? [];
  const painted = poses.filter((x) => Object.keys(x.cutouts).length >= 4).length;
  const done: Record<string, boolean> = {
    concept: !!image,
    edit: false, // optional: never a box to tick
    turnaround: viewsDone,
    sheet: !!d.sheet?.drawn && d.sheet.source === image,
    poses: poses.length > 0 && painted === poses.length,
    model: !!d.mesh,
  };
  const out: Record<string, { state: SectionState; detail?: string }> = {};
  for (const [id, mine] of Object.entries(SECTION_JOBS)) {
    const js = Object.entries(jobs).filter(([k]) => mine(k)).map(([, j]) => j);
    const state: SectionState = js.some((j) => j.status === "running") ? "running" : js.some((j) => j.status === "queued") ? "waiting" : done[id] ? "done" : "todo";
    out[id] = { state, ...(id === "poses" && poses.length ? { detail: `${painted}/${poses.length}` } : {}) };
  }
  return out;
}
