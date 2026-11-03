"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// The Film's three panes. Wide, all three sit side by side; narrow, these tabs pick the one shown.
export type ShotPane = "shots" | "stage" | "takes";

const PANES: { id: ShotPane; label: string }[] = [
  { id: "shots", label: "Shots" },
  { id: "stage", label: "Stage" },
  { id: "takes", label: "Takes" },
];

export function ShotTabs(props: { pane: ShotPane; onPane: (p: ShotPane) => void; counts: { shots: number; takes: number } }) {
  return (
    <div role="tablist" aria-label="Film panes" className="flex gap-1 border-b px-4 pt-4 lg:hidden">
      {PANES.map((p) => {
        const n = p.id === "shots" ? props.counts.shots : p.id === "takes" ? props.counts.takes : null;
        const on = props.pane === p.id;
        return (
          <Button key={p.id} role="tab" id={`pane-tab-${p.id}`} aria-selected={on} aria-controls={`pane-${p.id}`} variant={on ? "secondary" : "ghost"} size="sm" onClick={() => props.onPane(p.id)}>
            {p.label}
            {n !== null && <span className="font-mono text-xs text-muted-foreground">{n}</span>}
          </Button>
        );
      })}
    </div>
  );
}

// A pane's props: wide, always shown; narrow, shown only when its tab is picked.
export function paneProps(id: ShotPane, pane: ShotPane, className?: string) {
  return { id: `pane-${id}`, role: "tabpanel", className: cn(className, id !== pane && "max-lg:hidden") } as const;
}
