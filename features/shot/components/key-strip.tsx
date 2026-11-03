"use client";

import { useContext, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { ArrowLeftRight, Dices, ImageUp, Play, Plus, ScanFace, Scissors, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FadeImage } from "@/components/fade-image";
import { Textarea } from "@/components/ui/textarea";
import { chip } from "@/features/scene/components/chip";
import { JobStatus } from "@/features/wizard/components/job-status";
import { BEAT_NAMES, FPS, keyBeats, type BeatName } from "@/lib/camera";
import type { Job, Keyframes } from "@/lib/store";
import { cn } from "@/lib/utils";
import { cutKeys, fixKeyFace, keyHasFace, keyLine, replaceKey, rerollKey, saveCaption, setKeyBeats, swapKeys, uncutKeys } from "../actions/keyframes";
import { inShotNames, savedOff } from "../actions/shot";
import { ShotFrameContext } from "./shot-camera";

const LABEL: Record<BeatName, string> = { start: "Start", then: "Then", end: "End" };

// The words a caption names someone by: their roster name and its last word ("the red fox": "fox").
const offWords = (name: string) => [...new Set([name, name.split(/\s+/).at(-1) ?? ""].map((w) => w.trim().toLowerCase()))].filter((w) => w.length > 2 && w !== "character");
const says = (w: string, text: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:es|s)?\\b`, "i").test(text);

// The shot's keys on a timeline under the player: a ruler 0..N frames with each key at its frame,
// its thumb (the stage capture or the painted key), the beat it shows and its caption. A beat dragged
// onto another key swaps the two keys' beats and marks only them to paint again (One Shoot does it);
// + and x add or remove a key (a camera moment, onKeys); Play cross-fades the keys at their frames on
// a canvas, 24 fps, before a take is spent. Key 1 shows the line its paint opens with (who is on,
// with their pose) before Shot; who is the stage's key, so the line is asked again when the cast, a pose
// or a prop changes. Keys painted with another line than that (k.prompt opens with it) paint again.
// A painted key whose Florence line names someone who is off (a barrel-only key that still shows the
// fox) is marked with that name on its frame; a tap on the frame flips that key between the stage
// capture and the painted frame.
// others: the shots with a take, whose last frame can replace a key.
export function KeyStrip(props: { projectId: string; keyframes: Keyframes | null; current: boolean; beatsChanged?: boolean; canCut?: boolean; frames: number[]; length: number; job?: Job; who?: string; onKeys?: (frames: number[]) => Promise<unknown>; others?: { id: string; name: string }[] }) {
  const k = props.keyframes;
  const frameCtx = useContext(ShotFrameContext);
  const beats = frameCtx?.beats;
  const onBlock = frameCtx?.onBlock;
  const [painted, setPainted] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const running = props.job?.status === "running";
  const busy = pending || running;
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const [line, setLine] = useState<string | null>(null);
  const [face, setFace] = useState(true);
  const [off, setOff] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    keyLine(props.projectId).then((x) => live && setLine(x), () => live && setLine(null));
    keyHasFace(props.projectId).then((x) => live && setFace(x), () => live && setFace(true));
    Promise.all([savedOff(props.projectId), inShotNames(props.projectId)]).then(
      ([ids, names]) => live && setOff(ids.map((id) => names[id]).filter(Boolean)),
      () => live && setOff([]),
    );
    return () => void (live = false);
  }, [props.projectId, props.who]);
  const act = (fn: () => Promise<unknown>) => start(() => fn().then(() => setError(null), (e: Error) => setError(e.message)));

  const map = k ? keyBeats(k.raw.length, beats, k.beatAt) : [];
  const [shown, setShown] = useOptimistic(map);
  const words = (b: BeatName | null) => (b ? beats?.[b]?.trim() ?? "" : "");
  // Who is on (with their pose) and the props changed since the keys were painted: every one paints again.
  const whoChanged = !!k && !!line && !k.prompt.startsWith(line);
  // A key paints again when the words it shows differ from the ones it was painted with, or who did.
  const stale = (i: number) => (whoChanged && !!k?.keys[i]) || (k?.painted?.[i] != null ? k.painted[i] !== words(shown[i] ?? null) : !!props.beatsChanged && i > 0 && !!k?.keys[i]);
  // Who is off that key i's Florence line still names (the roster name, as the frame says it).
  const offIn = (i: number) => (k?.keys[i] && k.captions?.[i] ? off.filter((n) => offWords(n).some((w) => says(w, k.captions![i]!))) : []);
  // Shoot stays off while a painted key that will not paint again still shows someone who is off
  // (a stale one is painted again by Shot itself): the first such key, what it shows and the fix.
  const blocked = (k?.frames ?? []).map((_, i) => i).find((i) => offIn(i).length > 0 && !stale(i));
  const block = blocked === undefined ? null : `Key ${props.frames.indexOf(k!.frames[blocked]) + 1} still shows ${offIn(blocked).join(", ")}, who is off: paint it again (the dice) or fix Florence's line`;
  useEffect(() => {
    onBlock?.(block);
  }, [onBlock, block]);
  useEffect(() => () => onBlock?.(null), [onBlock]);
  const [flipped, setFlipped] = useState<number[]>([]);
  const flip = (i: number) => setFlipped((xs) => (xs.includes(i) ? xs.filter((x) => x !== i) : [...xs, i]));
  const moveBeat = (from: number, to: number) => {
    if (!k || from === to || to === 0 || from === 0) return;
    const next = [...shown];
    [next[from], next[to]] = [next[to], next[from]];
    start(async () => {
      setShown(next);
      await setKeyBeats(props.projectId, next).then(() => setError(null), (e: Error) => setError(e.message));
    });
  };
  // Tapped (no drag on touch): the key's beat steps to the next one with words.
  const have = BEAT_NAMES.filter((b) => words(b));
  const stepBeat = (i: number) => {
    if (!k || i === 0) return;
    const order: (BeatName | null)[] = [null, ...have];
    const next = [...shown];
    next[i] = order[(order.indexOf(shown[i] ?? null) + 1) % order.length];
    start(async () => {
      setShown(next);
      await setKeyBeats(props.projectId, next).then(() => setError(null), (e: Error) => setError(e.message));
    });
  };
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const last = props.length - 1;
  const pos = (f: number) => `${(100 * f) / Math.max(1, last)}%`;
  // + between two keys: the frame halfway, on the 8n grid LTX guides sit on.
  const between = (a: number, b: number) => {
    const f = Math.round((a + b) / 16) * 8;
    return f > a && f < b ? f : null;
  };
  const canEditKeys = !!props.onKeys && !busy;
  const keysAct = (fs: number[]) => props.onKeys && act(() => props.onKeys!(fs));

  // The animatic: the keys k shows, cross-faded frame by frame between their frames.
  const [at, setAt] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const srcs = k ? k.raw.map((r, i) => file(painted ? (k.keys[i] ?? r) : r)) : [];
  const play = () => setAt(0);
  const stop = () => setAt(null);
  const playing = at !== null;
  const srcKey = srcs.join("|");
  useEffect(() => {
    if (!playing || !k) return;
    const frames = k.frames;
    const end = frames.at(-1)!;
    const imgs = srcKey.split("|").map((s) => Object.assign(new Image(), { src: s }));
    let raf = 0;
    let t0: number | null = null;
    const draw = (now: number) => {
      const c = canvas.current?.getContext("2d");
      if (!c) return;
      if (t0 === null && imgs.every((im) => im.complete)) t0 = now;
      const f = t0 === null ? 0 : Math.min(end, Math.floor(((now - t0) / 1000) * FPS));
      const j = Math.max(0, frames.findLastIndex((x) => x <= f));
      const a = imgs[j];
      const b = imgs[Math.min(j + 1, imgs.length - 1)];
      const span = (frames[j + 1] ?? frames[j]) - frames[j];
      const mix = span > 0 ? (f - frames[j]) / span : 0;
      const { width: w, height: h } = c.canvas;
      c.globalAlpha = 1;
      if (a.complete && a.naturalWidth) c.drawImage(a, 0, 0, w, h);
      if (mix > 0 && b.complete && b.naturalWidth) {
        c.globalAlpha = mix;
        c.drawImage(b, 0, 0, w, h);
      }
      setAt(f);
      if (f < end) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, srcKey]);

  const ticks = Array.from({ length: Math.floor(last / FPS) + 1 }, (_, s) => s * FPS);
  const cut = k?.full !== undefined;

  return (
    <div data-tour="key-strip" className="flex flex-col gap-3 border-t pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Keys</span>
        <span className="min-w-0 flex-1 font-mono text-[11px] text-muted-foreground">
          {k ? (whoChanged ? "who is on changed: Shot paints the marked keys again" : props.current ? "up to date" : props.beatsChanged ? "the beats changed: Shot paints the marked keys again" : "out of date: Shot paints them again") : "made by Shot"}
        </span>
        {k && (
          <>
            <div role="group" aria-label="Show" className="flex gap-1">
              <button type="button" aria-pressed={!painted} className={chip(!painted)} onClick={() => setPainted(false)}>
                Stage
              </button>
              <button type="button" aria-pressed={painted} className={chip(painted)} onClick={() => setPainted(true)} disabled={!k.keys.some(Boolean)}>
                Painted
              </button>
            </div>
            {k.raw.length > 1 && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => swapKeys(props.projectId))} title="Key 1 and the last key trade pictures: the take starts where it ended">
                <ArrowLeftRight data-icon="inline-start" />
                Swap first and last
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={playing ? stop : play} title="The keys cross-faded at their frames, 24 fps: a quick look before a take">
              {playing ? <Square data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              {playing ? "Stop" : "Play"}
            </Button>
          </>
        )}
      </div>
      {running && props.job && <JobStatus message={props.job.detail ?? "Painting the keys"} startedAt={props.job.startedAt} expected={props.frames.length * 100} />}
      {playing && (
        <div className="relative overflow-hidden rounded-md border bg-card">
          <canvas ref={canvas} width={768} height={448} className="aspect-[768/448] w-full" />
          <span className="absolute top-1.5 left-1.5 rounded border bg-background/80 px-1 font-mono text-[10px] text-muted-foreground backdrop-blur">
            {at} / {k?.frames.at(-1)} · {((at ?? 0) / FPS).toFixed(1)} s
          </span>
        </div>
      )}

      {/* The ruler: a tick a second, a mark at each key, + between two keys, the playhead. */}
      <div className="relative mx-3 h-12" aria-label={`Frames 0 to ${last}`}>
        <div className="absolute inset-x-0 top-5 border-t" />
        {ticks.map((f) => (
          <span key={f} className="absolute top-0 -translate-x-1/2 font-mono text-[10px] text-muted-foreground" style={{ left: pos(f) }}>
            {f / FPS}s
          </span>
        ))}
        {props.frames.map((f, i) => (
          <span key={f} className={cn("absolute top-4 size-2 -translate-x-1/2 rotate-45 border", cut && k && !k.frames.includes(f) ? "bg-muted" : "border-primary bg-primary")} style={{ left: pos(f) }} title={`Key ${i + 1} · frame ${f}`} />
        ))}
        {props.frames.slice(1).map((b, i) => {
          const f = between(props.frames[i], b);
          return f !== null && props.frames.length < 8 ? (
            <Button key={f} size="icon-xs" variant="ghost" aria-label={`Add a key at frame ${f}`} title={`Add a key at frame ${f} (${(f / FPS).toFixed(1)} s)`} disabled={!canEditKeys} onClick={() => keysAct([...props.frames.slice(0, i + 1), f, ...props.frames.slice(i + 1)])} className="absolute top-6 -translate-x-1/2 text-muted-foreground" style={{ left: pos(f) }}>
              <Plus />
            </Button>
          ) : null;
        })}
        {playing && <span className="absolute top-3 h-5 w-px bg-primary" style={{ left: pos(at ?? 0) }} />}
      </div>

      <ol className={cn("grid grid-cols-2 gap-2 sm:grid-cols-[repeat(var(--keys),minmax(0,1fr))]", busy && "opacity-80")} style={{ "--keys": props.frames.length } as React.CSSProperties}>
        {props.frames.map((f, n) => {
          const i = k ? k.frames.indexOf(f) : -1;
          const raw = i >= 0 ? k!.raw[i] : null;
          const key = i >= 0 ? k!.keys[i] : null;
          const showPainted = painted !== flipped.includes(i);
          const src = raw ? (showPainted ? (key ?? raw) : raw) : null;
          const shows = i >= 0 ? offIn(i) : [];
          const beat = i >= 0 ? (shown[i] ?? null) : null;
          return (
            <li
              key={f}
              onDragOver={(e) => i > 0 && drag !== null && (e.preventDefault(), setOver(i))}
              onDragLeave={() => setOver((o) => (o === i ? null : o))}
              onDrop={(e) => (e.preventDefault(), drag !== null && moveBeat(drag, i), setDrag(null), setOver(null))}
              className={cn("flex min-w-0 flex-col overflow-hidden rounded-md border bg-card", shows.length > 0 && "border-destructive", over === i && "border-primary", i < 0 && "opacity-50")}
            >
              <div className="relative aspect-[768/448] w-full">
                {src ? <FadeImage src={file(src)} alt={`Key ${n + 1}, frame ${f}`} className={cn("absolute inset-0 size-full object-cover", showPainted && !key && "opacity-40")} /> : <div className="absolute inset-0 bg-muted" />}
                {raw && key && (
                  <button type="button" aria-label={`Key ${n + 1}: show the ${showPainted ? "stage capture" : "painted frame"}`} title={`Tap to show the ${showPainted ? "stage capture" : "painted frame"}`} onClick={() => flip(i)} className="absolute inset-0" />
                )}
                {running && showPainted && raw && !key && <div className="nifl-loading absolute inset-0 bg-transparent" />}
                <span className="absolute top-1.5 left-1.5 rounded border bg-background/80 px-1 font-mono text-[10px] text-muted-foreground backdrop-blur">
                  {n + 1} · {f}
                  {raw && key && (showPainted ? " · painted" : " · stage")}
                </span>
                {shows.length > 0 && (
                  <span className="absolute bottom-1.5 left-1.5 rounded border border-destructive bg-background/80 px-1 font-mono text-[10px] text-destructive backdrop-blur" title={`Florence sees ${shows.join(", ")} in this painted key, but ${shows.length > 1 ? "they are" : "it is"} off`}>
                    {shows.join(", ")}
                  </span>
                )}
                {n > 0 && n < props.frames.length - 1 && (
                  <Button size="icon-xs" variant="secondary" aria-label={`Remove key ${n + 1}`} title="Remove this key (its camera moment)" disabled={!canEditKeys} onClick={() => keysAct(props.frames.filter((x) => x !== f))} className="absolute top-1 right-1">
                    <X />
                  </Button>
                )}
              </div>
              <div className="flex flex-col gap-1.5 p-1.5">
                {i >= 0 ? (
                  <button
                    type="button"
                    draggable={i > 0 && !busy}
                    onDragStart={(e) => (e.dataTransfer.setData("text/plain", String(i)), setDrag(i))}
                    onDragEnd={() => (setDrag(null), setOver(null))}
                    onClick={() => stepBeat(i)}
                    disabled={i === 0 || busy || !have.length}
                    title={i === 0 ? "Key 1 shows the stage as staged" : "Drag onto another key to move this beat there; tap to change it"}
                    className={cn(chip(!!beat), "flex min-w-0 items-center gap-1 text-left", i > 0 && "cursor-grab disabled:cursor-not-allowed")}
                  >
                    <span className="shrink-0 font-medium">{beat ? LABEL[beat] : "As staged"}</span>
                    {beat && <span className="truncate">{words(beat)}</span>}
                  </button>
                ) : (
                  <span className="text-xs text-muted-foreground">{cut ? "Cut: not in the take" : "New: Shot captures and paints it"}</span>
                )}
                {n === 0 && line && (
                  <p className="text-[11px] leading-snug text-muted-foreground" title="The paint line: key 1 is painted with this first">
                    {line}
                  </p>
                )}
                {i >= 0 && stale(i) && <span className="font-mono text-[10px] text-primary">paints again</span>}
                {shows.length > 0 && !stale(i) && (
                  <p role="alert" className="text-[11px] leading-snug text-destructive">
                    Shows {shows.join(", ")}, who is off: Shoot waits. Paint it again (the dice) or fix Florence&apos;s line below if it is wrong.
                  </p>
                )}
                {/* Replace: the user's own picture, or the last frame of another shot's take. */}
                {i >= 0 && raw && !running && (
                  <div className="flex flex-wrap items-center gap-1">
                    <label className={cn("inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-card hover:text-foreground", busy && "pointer-events-none opacity-50")} title={`Put your own picture in key ${n + 1}`}>
                      <ImageUp className="size-3.5" />
                      Replace
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          const form = new FormData();
                          form.set("picture", f);
                          act(() => replaceKey(props.projectId, i, form));
                        }}
                      />
                    </label>
                    {!!props.others?.length && (
                      <select
                        aria-label={`Key ${n + 1} from another shot's last frame`}
                        disabled={busy}
                        value=""
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const form = new FormData();
                          form.set("from", e.target.value);
                          act(() => replaceKey(props.projectId, i, form));
                        }}
                        className="h-7 max-w-36 rounded-md border bg-transparent px-1 text-xs text-muted-foreground"
                      >
                        <option value="">Last frame of…</option>
                        {props.others.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
                {i >= 0 && raw && !key && !running && (
                  <div className="flex items-center gap-1.5">
                    <Button size="icon-xs" variant="outline" aria-label={`Paint key ${n + 1}`} title="Paint this key from its stage capture" disabled={busy} onClick={() => act(() => rerollKey(props.projectId, i))}>
                      <Dices />
                    </Button>
                    <span className="text-[11px] leading-snug text-muted-foreground">Not painted: this take does not read it</span>
                  </div>
                )}
                {i >= 0 && key && (
                  <>
                    <KeyCaption key={`${raw}-${k!.captions?.[i] ?? ""}`} text={k!.captions?.[i] ?? ""} frame={f} disabled={busy} onSave={(t) => act(() => saveCaption(props.projectId, i, t))} />
                    <div className="flex flex-wrap gap-1">
                      <Button size="icon-xs" variant="outline" aria-label={`Paint key ${n + 1} again`} title="Repaint this key with a new seed" disabled={busy} onClick={() => act(() => rerollKey(props.projectId, i))}>
                        <Dices />
                      </Button>
                      {face && (
                        <Button size="icon-xs" variant="outline" aria-label={`Fix the face in key ${n + 1}`} title="Repaint the face to match the character's sheet (its front close-up)" disabled={busy} onClick={() => act(() => fixKeyFace(props.projectId, i))}>
                          <ScanFace />
                        </Button>
                      )}
                      {props.canCut && i > 0 && i < k!.raw.length - 1 && (
                        <Button size="icon-xs" variant="outline" aria-label={`Cut the take at key ${n + 1}`} title={`End the take here, at frame ${f} (${((f + 1) / FPS).toFixed(1)} s): the keys after it go`} disabled={busy} onClick={() => act(() => cutKeys(props.projectId, i))}>
                          <Scissors />
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {k && have.length > 0 && <p className="text-xs text-muted-foreground">Drag a beat onto another key to show it there; only the keys whose beat changed paint again.</p>}
      {cut && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Cut at frame {k!.frames.at(-1)}: the take is {((k!.frames.at(-1)! + 1) / FPS).toFixed(1)} s instead of {((k!.full! + 1) / FPS).toFixed(1)} s.
          <button type="button" disabled={busy} onClick={() => act(() => uncutKeys(props.projectId))} className="underline hover:text-foreground disabled:opacity-50">
            Full length again
          </button>
          (Shot draws the keys again)
        </p>
      )}
      {props.job?.status === "error" && <p className="text-sm text-destructive">The keys failed: {props.job.error}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

// Florence's description of the painted key, a check on what it shows, not the paint line. Saved when
// the field loses focus, only if it changed; empty means the take prompt skips this key.
function KeyCaption(props: { text: string; frame: number; disabled: boolean; onSave: (text: string) => void }) {
  const [text, setText] = useState(props.text);
  return (
    <label className="flex flex-col gap-0.5">
      <span className="font-mono text-[10px] text-muted-foreground">Florence · check</span>
      <Textarea
        aria-label={`Florence's check: what key ${props.frame} shows`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== props.text.trim() && props.onSave(text)}
        placeholder="What Florence sees in the painted key"
        disabled={props.disabled}
        rows={3}
        className="min-h-0 resize-none text-xs"
      />
    </label>
  );
}
