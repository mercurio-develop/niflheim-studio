"use client";

import { Clapperboard, Gauge, Image as ImageIcon, LayoutGrid, Move3d } from "lucide-react";
import { FadeImage } from "@/components/fade-image";
import { ImageCard } from "@/components/ui/image-card";
import { LoadingDots } from "@/components/loading-dots";
import { cn } from "@/lib/utils";
import type { TakeStep } from "../take-steps";

const ICON: Record<string, typeof Gauge> = { key1: ImageIcon, clay: Move3d, take: Clapperboard, check: Gauge, sheet: LayoutGrid };

const STATE: Record<TakeStep["state"], { label: string; tone: string }> = {
  done: { label: "ready", tone: "text-primary" },
  stale: { label: "out of date: Shoot makes it again", tone: "text-amber-300" },
  running: { label: "working", tone: "text-primary" },
  todo: { label: "Shoot makes it", tone: "text-muted-foreground" },
};

// How the next take is made, in the order the jobs run (features/shot/take-steps.ts): each step a
// card with what goes in, so the user sees what Shoot will paint, record and shoot.
export function TakeSteps(props: { projectId: string; steps: TakeStep[] }) {
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  return (
    <section aria-label="How a take is made" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">How the take is made</h3>
      <ol className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {props.steps.map((s, i) => (
          <ImageCard
            key={s.id}
            mediaClassName={cn(s.state === "todo" && "border-dashed bg-card/40", s.state === "stale" && "opacity-60")}
            media={
              <div className="relative aspect-video w-full">
                {s.image ? <FadeImage src={file(s.image)} alt={s.title} className="size-full object-cover" /> : <Icon s={s} />}
                <span className="absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full bg-background/80 font-mono text-[11px] backdrop-blur">{i + 1}</span>
              </div>
            }
            title={s.title}
            actions={
              <span className={cn("flex items-center gap-1.5 pl-2 text-xs", STATE[s.state].tone)}>
                {s.state === "running" && <LoadingDots />}
                {s.state === "running" && s.detail ? s.detail : STATE[s.state].label}
              </span>
            }
            footer={<span className="line-clamp-2 text-muted-foreground">{s.state !== "running" && s.detail ? `${s.what} · ${s.detail}` : s.what}</span>}
          />
        ))}
      </ol>
    </section>
  );
}

function Icon({ s }: { s: TakeStep }) {
  const I = ICON[s.id] ?? ImageIcon;
  return (
    <span className="grid size-full place-items-center text-muted-foreground">
      <I aria-hidden className="size-6 opacity-60" />
    </span>
  );
}
