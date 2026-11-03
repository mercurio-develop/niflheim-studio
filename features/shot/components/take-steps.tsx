"use client";

import { CircleHelp, Clapperboard, Film, FileVideo, Gauge, Image as ImageIcon, LayoutGrid, Move3d, User } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { FadeImage } from "@/components/fade-image";
import { ImageCard } from "@/components/ui/image-card";
import { Tour } from "@/components/ui/tour";
import { LoadingDots } from "@/components/loading-dots";
import type { Keyframes, ShotKind } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { TakeStep } from "../take-steps";
import { tourFor } from "../take-tours";

const ICON: Record<string, typeof Gauge> = { key1: ImageIcon, clay: Move3d, take: Clapperboard, check: Gauge, sheet: LayoutGrid, end: ImageIcon };

const STATE: Record<TakeStep["state"], { label: string; tone: string }> = {
  done: { label: "ready", tone: "text-primary" },
  stale: { label: "out of date", tone: "text-amber-300" },
  running: { label: "working", tone: "text-primary" },
  todo: { label: "to make", tone: "text-muted-foreground" },
};

const KINDS: { id: ShotKind; title: string; line: string; icon: typeof Gauge }[] = [
  { id: "character", title: "Character direction", line: "The sheet holds who they are; Key 1 sets where they stand. 5 s, no camera move.", icon: User },
  { id: "camera", title: "Camera & motion", line: "Key 1 sets the look; the camera move you made in 3D drives the motion.", icon: Film },
];

// How the take is made, step by step, at the top of Film (features/shot/take-steps.ts for what
// each step reads): first how (Character direction or Camera & motion), then each step with its
// own button, each waiting for the one before. Camera: Key 1, then the camera move (the clay clip),
// then the take. Character: the sheet (made on Person), Key 1 when the take starts from it, then
// the take. Every step ends in Check, which picks the steadiest take.
export function TakeSteps(props: {
  projectId: string;
  steps: TakeStep[];
  kind: ShotKind;
  onKind: (kind: ShotKind) => void;
  fromKey: boolean;
  endOnKey: boolean;
  keyframes: Keyframes | null;
  busy: boolean;
  phase: string | null;
  count: number;
  onPaintKey: () => void;
  onPaintFresh: () => void; // stop continuing the shot before, then paint Key 1 from the stage
  onPaintEnd: () => void;
  onRecordMove: () => void;
  onImportMove: (video: File, key1?: File) => void; // a greybox video as the guide, and the user's own Key 1
  onShoot: () => void;
  onView?: (view: "stage" | "takes") => void; // a tour step shows the 3D stage or the takes first
}) {
  const [touring, setTouring] = useState<string | null>(null);
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const camera = props.kind === "camera";
  const by = Object.fromEntries(props.steps.map((s) => [s.id, s])) as Record<string, TakeStep | undefined>;
  const ready = (id: string) => by[id]?.state === "done";
  const last = props.keyframes ? props.keyframes.raw.length - 1 : -1;
  const endPainted = last > 0 && !!props.keyframes?.keys[last];
  // The last key's card (End on the last key, a camera take), from the keys the strip shows.
  const end: TakeStep | null =
    camera && props.endOnKey && last > 0
      ? { id: "end", title: "Last key", what: "The painted last key the take lands on", state: endPainted ? "done" : "todo", image: props.keyframes!.keys[last] ?? props.keyframes!.raw[last] }
      : null;
  const steps = props.steps.flatMap((s) => (s.id === "key1" && !camera && !props.fromKey ? [] : s.id === "clay" && end ? [s, end] : [s]));
  const takeWaits = camera
    ? !ready("key1") ? "Paint Key 1 first" : !ready("clay") ? "Record the camera move first" : end && !endPainted ? "Paint the last key first" : null
    : !ready("sheet") ? "Make the sheet on Character first" : props.fromKey && !ready("key1") ? "Paint Key 1 first" : null;

  const action = (s: TakeStep) => {
    if (s.id === "key1" && s.seeded)
      return (
        <Button data-tour="step-key1" size="sm" variant="outline" disabled={props.busy} onClick={props.onPaintFresh} title="Key 1 is now the last frame of the shot before. This stops continuing it and paints Key 1 from the stage, with the pose and camera you set.">
          <ImageIcon data-icon="inline-start" />
          Paint from the stage
        </Button>
      );
    if (s.id === "key1")
      return (
        <Button data-tour="step-key1" size="sm" variant={ready("key1") ? "ghost" : "default"} disabled={props.busy} onClick={props.onPaintKey}>
          <ImageIcon data-icon="inline-start" />
          {s.state === "todo" ? "Paint key 1" : "Paint again"}
        </Button>
      );
    if (s.id === "clay")
      return (
        <span className="flex flex-wrap gap-1.5">
          <Button data-tour="step-clay" size="sm" variant={ready("clay") ? "ghost" : "default"} disabled={props.busy || !ready("key1")} title={ready("key1") ? (s.detail?.startsWith("Imported") ? "Draws the move from the stage instead of your video" : undefined) : "Paint Key 1 first"} onClick={props.onRecordMove}>
            <Move3d data-icon="inline-start" />
            {ready("clay") ? "Record again" : "Record the move"}
          </Button>
          {/* A greybox playblast (Blender: grey, 24 fps, the shot's length) as the guide; pick an image
              with it to use as Key 1, else its frame 0 is painted. */}
          <label title="A grey 3D playblast (MP4, MOV or WebM, 24 fps, at least the shot's length) moves the camera and everyone. Pick an image with it to use as Key 1; else its first frame is painted." className={cn(buttonVariants({ size: "sm", variant: "ghost" }), props.busy ? "pointer-events-none opacity-50" : "cursor-pointer")}>
            <FileVideo data-icon="inline-start" />
            Import video
            <input
              type="file"
              accept="video/mp4,video/quicktime,video/webm,image/png,image/jpeg,image/webp"
              multiple
              disabled={props.busy}
              className="sr-only"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                const video = files.find((f) => f.type.startsWith("video/"));
                if (video) props.onImportMove(video, files.find((f) => f.type.startsWith("image/")));
              }}
            />
          </label>
        </span>
      );
    if (s.id === "end")
      return (
        <Button data-tour="step-end" size="sm" variant={endPainted ? "ghost" : "default"} disabled={props.busy || !ready("key1")} onClick={props.onPaintEnd}>
          <ImageIcon data-icon="inline-start" />
          {endPainted ? "Paint again" : "Paint last key"}
        </Button>
      );
    if (s.id === "sheet")
      return ready("sheet") ? null : (
        <Link data-tour="step-sheet" href={`/p/${props.projectId}/character#sheet`} className={buttonVariants({ size: "sm", variant: "default" })}>
          <LayoutGrid data-icon="inline-start" />
          Make it on Character
        </Link>
      );
    if (s.id === "take")
      return (
        <Button data-tour="step-take" size="sm" disabled={props.busy || !!takeWaits} title={takeWaits ?? undefined} onClick={props.onShoot}>
          {s.state === "running" ? <LoadingDots /> : <Clapperboard data-icon="inline-start" />}
          Shot {props.count} take{props.count === 1 ? "" : "s"}
        </Button>
      );
    return null;
  };

  return (
    <section aria-label="How do you want to make the take" className="flex flex-col gap-3 rounded-xl border bg-card/30 p-4">
      <h2 className="text-lg font-semibold tracking-tight">How do you want to make the take?</h2>
      <div role="radiogroup" aria-label="What guides the take" className="grid gap-2 sm:grid-cols-2">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={props.kind === k.id}
            disabled={props.busy}
            onClick={() => props.kind !== k.id && props.onKind(k.id)}
            className={cn(
              "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors disabled:opacity-60",
              props.kind === k.id ? "border-primary bg-primary/10" : "hover:border-ring/60 hover:bg-card",
            )}
          >
            <k.icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", props.kind === k.id ? "text-primary" : "text-muted-foreground")} />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">{k.title}</span>
              <span className="text-xs leading-snug text-muted-foreground">{k.line}</span>
            </span>
          </button>
        ))}
      </div>
      {props.phase && (
        <p role="status" className="flex items-center gap-2 text-xs text-primary">
          <LoadingDots />
          {props.phase}
        </p>
      )}
      <ol className={cn("grid grid-cols-2 gap-3", steps.length > 4 ? "md:grid-cols-5" : "md:grid-cols-4")}>
        {steps.map((s, i) => (
          <ImageCard
            key={s.id}
            className="group"
            mediaClassName={cn(s.state === "todo" && "border-dashed bg-card/40", s.state === "stale" && "opacity-60")}
            media={
              <div className="relative aspect-video w-full">
                {s.image ? <FadeImage src={file(s.image)} alt={s.title} className="size-full object-cover" /> : <Icon s={s} />}
                <span className="absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full bg-background/80 font-mono text-[11px] backdrop-blur">{i + 1}</span>
                {tourFor(s.id, props.kind).length > 0 && (
                  <button
                    type="button"
                    aria-label={`Show me how: ${s.title}`}
                    title="Show me how"
                    onClick={() => setTouring(s.id)}
                    className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full border bg-background/85 text-muted-foreground backdrop-blur transition-opacity hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                  >
                    <CircleHelp className="size-4" />
                  </button>
                )}
              </div>
            }
            title={s.title}
            meta={
              <span className={cn("inline-flex items-center gap-1", STATE[s.state].tone)}>
                {s.state === "running" && <LoadingDots />}
                {s.state === "running" && s.detail ? s.detail : STATE[s.state].label}
              </span>
            }
            actions={action(s)}
            footer={<span className="line-clamp-2 text-muted-foreground">{s.state !== "running" && s.detail ? `${s.what} · ${s.detail}` : s.what}</span>}
          />
        ))}
      </ol>
      {takeWaits && <p className="text-xs text-muted-foreground">Next: {takeWaits.replace(/ first$/, "")}.</p>}
      {touring && (
        <Tour
          steps={tourFor(touring, props.kind).map((t) => ({ target: t.target, title: t.title, body: t.body, before: t.view && (() => props.onView?.(t.view!)) }))}
          onClose={() => setTouring(null)}
        />
      )}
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
