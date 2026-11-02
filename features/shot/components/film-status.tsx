import { ComfyStatus } from "@/features/wizard/components/comfy-status";
import type { Job } from "@/lib/store";
import { peakGb } from "@/lib/vram";

// The Film status bar under the three panes: ComfyUI (online, offline, a refused job), the queue (this
// project's running jobs, what the first one is doing) and the VRAM the running workflow peaks at
// (lib/vram.ts, measured), so a user sees why a take waits before opening anything.
export function FilmStatus(props: { jobs: Record<string, Job> }) {
  const running = Object.entries(props.jobs).filter(([, j]) => j.status === "running");
  const first = running[0]?.[1];
  const peak = (() => {
    const w = first?.record?.workflow;
    try {
      return w ? peakGb(w) : null;
    } catch {
      return null;
    }
  })();
  return (
    <footer aria-label="Status" className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-t bg-background/95 px-4 py-1.5 font-mono text-xs text-muted-foreground backdrop-blur">
      <ComfyStatus />
      <span title={running.map(([k, j]) => `${k}${j.detail ? `: ${j.detail}` : ""}`).join("\n") || "Nothing running"}>
        queue <span className="text-foreground">{running.length}</span>
        {first && ` · ${running[0][0]}${first.detail ? `: ${first.detail}` : ""}`}
      </span>
      <span title="The peak the running workflow was measured at (lib/vram.ts); the guard checks the card's free VRAM before each job">
        VRAM {peak !== null ? <span className="text-foreground">~{peak.toFixed(1)} GB peak</span> : "idle"}
      </span>
    </footer>
  );
}
