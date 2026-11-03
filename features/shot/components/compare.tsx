"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Take } from "@/lib/store";
import { cn } from "@/lib/utils";

const FPS = 24;
const two = (n: number) => String(n).padStart(2, "0");
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;

// Two takes of the shot at the same frame: side by side, or one over the other with a wipe to drag.
// One transport drives both: A leads, B is held to A's time (to the frame) while they play, and a
// scrub or a frame step moves both. Esc closes; Space plays; Left and Right step a frame.
export function Compare(props: { takes: Take[]; a: number; b: number; file: (f: string) => string; onClose: () => void }) {
  const { takes, onClose } = props;
  const [a, setA] = useState(props.a);
  const [b, setB] = useState(props.b);
  const [mode, setMode] = useState<"side" | "wipe">("side");
  const [wipe, setWipe] = useState(50);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [length, setLength] = useState(0);
  const va = useRef<HTMLVideoElement>(null);
  const vb = useRef<HTMLVideoElement>(null);

  const seek = (s: number) => {
    const x = Math.max(0, Math.min(s, va.current?.duration || length || s));
    for (const v of [va.current, vb.current]) if (v) v.currentTime = Math.min(x, v.duration || x);
    setT(x);
  };
  const play = (on: boolean) => {
    for (const v of [va.current, vb.current]) if (v) void (on ? v.play().catch(() => {}) : v.pause());
    setPlaying(on);
  };
  const step = (d: number) => {
    play(false);
    seek(Math.round(t * FPS + d) / FPS);
  };

  // B follows A: more than half a frame apart, it is put back on A's time.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const x = va.current, y = vb.current;
      if (x && y) {
        if (x.currentTime < (y.duration || Infinity) && Math.abs(y.currentTime - x.currentTime) > 0.5 / FPS) y.currentTime = x.currentTime;
        setT(x.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // A new pair (or a new layout, which mounts them again) starts paused on the frame the last was on.
  useEffect(() => {
    play(false);
    seek(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, b, mode]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("select")) return;
      if (e.key === "Escape") onClose();
      else if (e.key === " ") play(!playing);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const pick = (value: number, set: (n: number) => void, label: string) => (
    <label className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
      {label}
      <select value={value} onChange={(e) => set(Number(e.target.value))} className="rounded-md border bg-background px-1.5 py-1 text-foreground">
        {takes.map((x, k) => (
          <option key={x.video} value={k}>
            Take {two(k + 1)}
            {x.draft ? " (draft)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
  const tag = (k: number, side: string) => <span className={cn("absolute top-2 rounded-md bg-background/80 px-1.5 py-0.5 font-mono text-xs text-foreground backdrop-blur", side)}>{two(k + 1)}</span>;
  const video = (k: number, ref: React.RefObject<HTMLVideoElement | null>, lead: boolean, style?: React.CSSProperties) => (
    <video
      key={takes[k].video}
      ref={ref}
      src={props.file(takes[k].video)}
      data-play-group="compare"
      muted={!lead}
      playsInline
      preload="auto"
      style={style}
      onDurationChange={lead ? (e) => setLength(e.currentTarget.duration) : undefined}
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = Math.min(t, e.currentTarget.duration);
      }}
      onEnded={lead ? () => (seek(0), play(true)) : undefined}
      className="absolute inset-0 h-full w-full object-contain"
    />
  );

  return createPortal(
    <div role="dialog" aria-modal aria-label="Compare two takes" className="nifl-enter fixed inset-0 z-50 flex flex-col gap-3 bg-background p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-foreground">Compare</span>
        {pick(a, setA, "A")}
        {pick(b, setB, "B")}
        <div className="flex gap-0.5 rounded-lg border p-0.5 text-xs">
          {(["side", "wipe"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cn("rounded-md px-2.5 py-1 transition-colors", mode === m ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {m === "side" ? "Side by side" : "Wipe"}
            </button>
          ))}
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Close" className="ml-auto" onClick={onClose}>
          <X />
        </Button>
      </div>
      {mode === "side" ? (
        <div className="grid min-h-0 flex-1 content-center gap-3 sm:grid-cols-2">
          <div className="relative aspect-[768/448] w-full overflow-hidden rounded-md border bg-black">
            {video(a, va, true)}
            {tag(a, "left-2")}
          </div>
          <div className="relative aspect-[768/448] w-full overflow-hidden rounded-md border bg-black">
            {video(b, vb, false)}
            {tag(b, "left-2")}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <div className="relative aspect-[768/448] max-h-full w-full select-none overflow-hidden rounded-md border bg-black">
            {video(b, vb, false)}
            {video(a, va, true, { clipPath: `inset(0 ${100 - wipe}% 0 0)` })}
            <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-primary" style={{ left: `${wipe}%` }} />
            {tag(a, "left-2")}
            {tag(b, "right-2")}
            <input type="range" min={0} max={100} value={wipe} onChange={(e) => setWipe(Number(e.target.value))} aria-label="Wipe between A and B" className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0" />
          </div>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="Previous frame" onClick={() => step(-1)}>
          <ChevronLeft />
        </Button>
        <Button size="icon-sm" variant="default" aria-label={playing ? "Pause both" : "Play both"} onClick={() => play(!playing)}>
          {playing ? <Pause /> : <Play />}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Next frame" onClick={() => step(1)}>
          <ChevronRight />
        </Button>
        <input type="range" min={0} max={length || 5} step={1 / FPS} value={t} onChange={(e) => (play(false), seek(Number(e.target.value)))} aria-label="Frame of both takes" className="min-w-0 flex-1 accent-primary" />
        <span className="shrink-0 font-mono text-xs text-muted-foreground">
          {clock(t)} · frame {Math.round(t * FPS)}
        </span>
      </div>
      <p className="text-[10px] text-muted-foreground">Space plays both · ← → a frame · Esc closes</p>
    </div>,
    document.body,
  );
}
