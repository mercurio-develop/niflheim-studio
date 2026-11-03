"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Play, SlidersHorizontal, Square, TriangleAlert } from "lucide-react";
import { FOCUS, FPS, FRAMINGS, MOVES, SIZES, crossWalk, frameCount, type CameraMove, type Subject, type Vec } from "@/lib/camera";
import { saveCamera } from "../actions/camera";
import { chip } from "./chip";
import { cn } from "@/lib/utils";

// The camera move on the shot's picture. The bar holds the preset, the length, Play and More (and
// what the page hands it, Shot); More opens framing, move, walk, distance, height, Around, Focus
// and Ease. It renders absolute pieces, so it goes inside the stage's frame. The path shows in the
// stage (from above), Play flies it, and frames that leave the space the stage holds are counted.
// Saved a moment after the last change.

export function CameraSection(props: {
  projectId: string;
  move: CameraMove;
  onMove: (m: CameraMove) => void;
  start: Vec | null; // where the move starts today, which the Height slider raises or lowers
  subject: Subject | null; // where the character stands, how tall and which way they face, to start a walk
  subjects?: { id: string; label: string }[]; // what the camera can work around: main, placed assets, none
  outside: number; // frames outside the stage's space
  close?: number; // the first frame the camera is too close to the character, or -1
  playing: boolean;
  onPlay: (on: boolean) => void;
  ready: boolean; // a character stands on the stage
  extra?: React.ReactNode; // the last thing on the bar: Shot
  presets?: { id: string; label: string; line: string; actor: string }[]; // one click: framing, move and the actor's walk
  onPreset?: (id: string, side: 1 | -1) => void;
  more: boolean; // the expert panel open
  onMore: (on: boolean) => void;
}) {
  const m = props.move;
  const spec = MOVES.find((x) => x.id === m.move)!;
  const framing = FRAMINGS.find((x) => x.id === (m.framing ?? "painting"))!;
  const frames = frameCount(m.seconds);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  // A change by hand leaves the preset and the size it was set from; length, ease and focus keep them.
  const set = (patch: Partial<CameraMove>) => props.onMove({ ...m, ...patch, ...(Object.keys(patch).every((k) => ["seconds", "ease", "focus"].includes(k)) ? {} : { preset: undefined, size: undefined }) });
  const size = SIZES.find((x) => x.id === m.size);
  const preset = props.presets?.find((x) => x.id === m.preset);
  const more = props.more;
  const [folded, setFolded] = useState(false);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    const t = setTimeout(() => start(() => saveCamera(props.projectId, m).then(() => setError(null), (e: Error) => setError(e.message))), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.preset, m.side, m.move, m.amount, m.seconds, m.ease, m.framing, m.from?.join(), m.to?.join(), m.walk?.to.join(), m.walk?.from.join(), m.focus, m.pose, m.poseThen, m.subject]);

  const near = (props.close ?? -1) >= 0;
  return (
    <>
      {props.ready && (
        // Only its controls take clicks: the row's empty left part lies over the view and shading
        // pill (Fly, Painting, Clay), which it used to cover.
        <div className="pointer-events-none absolute top-3 right-3 left-44 z-20 flex flex-wrap items-center justify-end gap-2 [&>*]:pointer-events-auto">
          {/* The camera's own controls in one glass pill, the same as the view and shading one on the left. */}
          <div className="flex flex-wrap items-center gap-1 rounded-full border bg-background/80 p-1 text-xs shadow-sm backdrop-blur">
            {!!props.presets?.length && (
              <>
                <select
                  data-tour="camera-move"
                  aria-label="Shot preset"
                  value={m.preset ?? ""}
                  onChange={(e) => e.target.value && props.onPreset?.(e.target.value, m.side ?? 1)}
                  title={preset ? preset.line : size ? `${size.line} Pick a preset to start from one.` : "Set by hand (Camera). Pick a shot to start again from a preset."}
                  className="h-7 max-w-36 rounded-full bg-transparent px-2.5 text-xs font-medium hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {m.preset === undefined && <option value="">{size ? size.label : "By hand"}</option>}
                  {props.presets.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
                {preset?.actor === "across" && (
                  <button type="button" aria-label="Walk the other way" className="h-7 rounded-full px-2.5 text-muted-foreground hover:text-foreground" onClick={() => props.onPreset?.(preset.id, m.side === -1 ? 1 : -1)}>
                    {m.side === -1 ? "← walks left" : "walks right →"}
                  </button>
                )}
                <span aria-hidden className="h-3.5 w-px bg-border/70" />
              </>
            )}
            <label data-tour="camera-length" className="flex h-7 items-center gap-1.5 px-2 text-muted-foreground" title="Up to 5 s: longer takes drift. A longer moment is two shots.">
              Length
              <input aria-label="Length" type="range" min={2} max={5} step={0.5} value={Math.min(5, m.seconds)} onChange={(e) => set({ seconds: Number(e.target.value) })} className="w-16 accent-primary" />
              <span className="w-7 text-right font-mono text-foreground">{m.seconds} s</span>
            </label>
            <span aria-hidden className="h-3.5 w-px bg-border/70" />
            <button type="button" data-tour="camera-play" onClick={() => props.onPlay(!props.playing)} className={cn("flex h-7 items-center gap-1 rounded-full px-2.5 font-medium transition-colors", props.playing ? "bg-primary text-primary-foreground" : "hover:bg-card")}>
              {props.playing ? <Square className="size-3.5" /> : <Play className="size-3.5" />}
              {props.playing ? "Stop" : "Play"}
            </button>
            <button type="button" data-tour="camera-more" aria-pressed={more} aria-expanded={more} onClick={() => props.onMore(!more)} className={cn("flex h-7 items-center gap-1 rounded-full px-2.5 font-medium transition-colors", more ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground")}>
              <SlidersHorizontal className="size-3.5" />
              Camera
            </button>
          </div>
          {props.extra}
        </div>
      )}
      {/* The camera's settings: a narrow panel on the right that folds to its title, so the stage
          stays in view while you tune it. */}
      {props.ready && more && (
        <div className="absolute top-14 right-3 z-20 flex max-h-[calc(100%-4.5rem)] w-[min(21rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-lg border bg-background/90 text-xs shadow-lg backdrop-blur">
          <button type="button" aria-expanded={!folded} onClick={() => setFolded(!folded)} className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-left font-medium hover:bg-card/60">
            <span className="flex-1">Camera</span>
            <span className="font-normal text-muted-foreground">{folded ? "show" : "fold"}</span>
          </button>
          <div hidden={folded} className="min-h-0 overflow-y-auto p-3">
          <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2.5">
            {!!props.subjects && props.subjects.length > 2 && (
              <>
                <span className="text-xs text-muted-foreground">Around</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {props.subjects.map((x) => (
                    <button key={x.id} type="button" aria-pressed={(m.subject ?? "main") === x.id} className={chip((m.subject ?? "main") === x.id)} onClick={() => set({ subject: x.id === "main" ? undefined : x.id })}>
                      {x.label}
                    </button>
                  ))}
                </div>
              </>
            )}
            <span className="text-xs text-muted-foreground">Framing</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {FRAMINGS.map((x) => (
                <button key={x.id} type="button" aria-pressed={framing.id === x.id} className={chip(framing.id === x.id)} onClick={() => set({ framing: x.id, from: x.id === "free" ? (m.from ?? props.start ?? undefined) : m.from })}>
                  {x.label}
                </button>
              ))}
            </div>
            <span />
            <p className="-mt-1 text-xs text-muted-foreground">{framing.line}</p>

            {props.start && (
              <>
                <label htmlFor="cam-height" className="text-xs text-muted-foreground">
                  Height
                </label>
                <div className="flex items-center gap-3">
                  <input
                    id="cam-height"
                    type="range"
                    min={0.2}
                    max={4}
                    step={0.05}
                    value={Math.min(4, Math.max(0.2, props.start[1]))}
                    onChange={(e) => set({ framing: "free", from: [props.start![0], Number(e.target.value), props.start![2]] })}
                    className="w-full accent-primary"
                  />
                  <span className="w-14 text-right font-mono text-xs text-muted-foreground">{props.start[1].toFixed(2)} m</span>
                </div>
              </>
            )}

            <span className="text-xs text-muted-foreground">Move</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {MOVES.map((x) => (
                <button key={x.id} type="button" aria-pressed={m.move === x.id} className={chip(m.move === x.id)} onClick={() => set({ move: x.id, amount: x.value, to: undefined })}>
                  {x.label}
                </button>
              ))}
            </div>
            <span />
            <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              {spec.line}
              {m.to ? (
                <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => set({ to: undefined })}>
                  End moved from above · back to the preset
                </button>
              ) : (
                <span>Drag either end of the path from above to change it.</span>
              )}
            </p>

            <span className="text-xs text-muted-foreground">Character</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" aria-pressed={!m.walk} className={chip(!m.walk)} onClick={() => set({ walk: undefined })}>
                Stands still
              </button>
              <button
                type="button"
                aria-pressed={!!m.walk}
                className={chip(!!m.walk)}
                disabled={!props.subject || !props.start}
                onClick={() => {
                  if (m.walk || !props.subject || !props.start) return;
                  set({ walk: crossWalk(props.subject, props.start) });
                }}
              >
                Walks
              </button>
              {m.walk && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{Math.hypot(m.walk.to[0] - m.walk.from[0], m.walk.to[2] - m.walk.from[2]).toFixed(1)} m · drag the yellow ring from above</span>}
            </div>

            {spec.max !== spec.min && (
              <>
                <label htmlFor="cam-amount" className="text-xs text-muted-foreground">
                  {spec.unit === "°" ? "Angle" : "Distance"}
                </label>
                <div className="flex items-center gap-3">
                  <input id="cam-amount" type="range" min={spec.min} max={spec.max} step={spec.step} value={m.amount} onChange={(e) => set({ amount: Number(e.target.value), to: undefined })} className="w-full accent-primary" />
                  <span className="w-14 text-right font-mono text-xs text-muted-foreground">
                    {m.amount}
                    {spec.unit === "°" ? "°" : ` ${spec.unit}`}
                  </span>
                </div>
              </>
            )}

            <span className="text-xs text-muted-foreground">Focus</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {FOCUS.map((x) => (
                <button key={x.id} type="button" aria-pressed={(m.focus ?? "deep") === x.id} className={chip((m.focus ?? "deep") === x.id)} onClick={() => set({ focus: x.id })}>
                  {x.label}
                </button>
              ))}
              {(m.focus ?? "deep") !== "deep" && <span className="ml-2 text-[11px] text-muted-foreground">The keyframes and the take paint the blur; the 3D view stays sharp.</span>}
            </div>

            <span className="text-xs text-muted-foreground">Ease</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" aria-pressed={m.ease} className={chip(m.ease)} onClick={() => set({ ease: !m.ease })}>
                Ease in and out
              </button>
              <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                {frames} frames at {FPS} fps
              </span>
            </div>
          </div>
          </div>
        </div>
      )}
      {props.ready && (near || props.outside > 0) && (
        <p className="absolute right-3 bottom-20 z-20 flex max-w-[50%] items-start gap-1.5 rounded bg-background/80 px-2 py-1 text-xs backdrop-blur">
          <TriangleAlert className={near ? "mt-px size-3.5 shrink-0 text-destructive" : "mt-px size-3.5 shrink-0 text-tone-yellow"} />
          <span className={near ? "text-destructive" : "text-muted-foreground"}>
            {near ? `From frame ${props.close} the camera is right against them: drag the path's end (from above) away, or shorten the move.` : `${props.outside} of ${frames} frames leave the stage's space (red from above): holes or stretched shapes.`}
          </span>
        </p>
      )}
      {error && <p className="absolute top-14 left-3 z-20 rounded bg-background/80 px-2 py-1 text-xs text-destructive">{error}</p>}
    </>
  );
}
