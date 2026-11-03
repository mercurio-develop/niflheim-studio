"use client";

import { useEffect, useRef, useState } from "react";
import type { Join } from "@/lib/store";
import { cn } from "@/lib/utils";

// A clip to play: a picked take as the reel plays it, how the clip before joins it (null: the first),
// whether it starts on the frame the one before ended on, and the seam made for a seam join.
export type JoinedClip = { shot: string; letter: string; video: string; join: Join | null; starts: boolean; seam: string | null };

const FRAME = 1 / 24;
const FADE = 0.5; // as scripts/reel.py: a fade or dip takes half a second, over the end of the clip before

// What plays, one segment after another: skip/trim in seconds off the start and end, fade how it
// comes in. A seam plays between its two clips without its first and last frame (they are A's last
// and B's first); a clip chained off the one before (cut) drops its first frame so it shows once.
type Segment = { src: string; label: string; skip: number; trim: number; fade: "fade" | "dip" | null };

function segments(clips: JoinedClip[], file: (f: string) => string): Segment[] {
  return clips.flatMap((c): Segment[] => {
    const at = { src: file(c.video), label: c.letter, trim: 0 };
    if (c.join === "seam" && c.seam) return [{ src: file(c.seam), label: `seam → ${c.letter}`, skip: FRAME, trim: FRAME, fade: null }, { ...at, skip: 0, fade: null }];
    if (c.join === "fade" || c.join === "dip") return [{ ...at, skip: 0, fade: c.join }];
    return [{ ...at, skip: c.starts ? FRAME : 0, fade: null }];
  });
}

function load(v: HTMLVideoElement, s: Segment) {
  v.pause();
  v.src = s.src;
  v.style.opacity = "0";
  v.style.zIndex = "0";
  v.volume = 1;
  if (s.skip) v.addEventListener("loadedmetadata", () => void (v.currentTime = s.skip), { once: true });
  v.load();
}

// Once a video shows its first new frame (play() alone can leave the old picture up for a moment).
function onFrame(v: HTMLVideoElement, fn: () => void) {
  if ("requestVideoFrameCallback" in v) v.requestVideoFrameCallback(() => fn());
  else (v as HTMLMediaElement).addEventListener("playing", fn, { once: true });
}

// The chosen takes back to back in one player, joined as the reel joins them: two videos, the next
// one loaded and waiting under the one playing, so a cut swaps on its first frame (no black, no
// pop), a fade or dip crosses over the last half second, and a seam plays its bridge between.
export function JoinedPlayer(props: { clips: JoinedClip[]; file: (f: string) => string; className?: string; onEnd?: () => void }) {
  const one = useRef<HTMLVideoElement>(null);
  const two = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const key = JSON.stringify(props.clips);
  const { file, onEnd } = props;

  useEffect(() => {
    const list = segments(JSON.parse(key) as JoinedClip[], file);
    if (!list.length || !one.current || !two.current) return;
    const els = [one.current, two.current];
    let cur = 0;
    let i = 0;
    let handing = false;
    let frame = 0;
    let live = true;
    let shown: string | null = null;
    load(els[0], list[0]);
    if (list[1]) load(els[1], list[1]);
    els[0].style.opacity = "1";
    els[0].play().catch(() => {});

    const done = () => {
      handing = false;
      els[cur].pause();
      els[cur].style.opacity = "0";
      cur = 1 - cur;
      i += 1;
      els[cur].style.opacity = "1";
      els[cur].volume = 1;
      if (list[i + 1]) load(els[1 - cur], list[i + 1]);
    };

    const tick = () => {
      if (!live) return;
      frame = requestAnimationFrame(tick);
      const a = els[cur];
      const b = els[1 - cur];
      const seg = list[i];
      const next = list[i + 1];
      if (shown !== seg.label) setNow((shown = seg.label));
      if (!a.duration) return;
      const left = a.duration - seg.trim - a.currentTime;
      if (!next) {
        if (a.ended || left <= FRAME / 2) {
          a.pause();
          cancelAnimationFrame(frame);
          setNow(null);
          onEnd?.();
        }
        return;
      }
      if (handing) return;
      const over = next.fade ? Math.min(FADE, a.duration / 2) : 0;
      if (left > over + FRAME / 2 && !a.ended) return;
      handing = true;
      b.style.zIndex = "1";
      a.style.zIndex = "0";
      if (!next.fade) {
        // A cut or a seam: hold this clip's last frame until the next one shows its first.
        if (seg.trim) a.pause();
        b.play().catch(() => {});
        onFrame(b, () => live && ((b.style.opacity = "1"), done()));
        return;
      }
      // A fade crosses the two; a dip goes through black (out in the first half, in in the second).
      b.play().catch(() => {});
      const t0 = performance.now();
      const step = () => {
        if (!live) return;
        const t = Math.min(1, (performance.now() - t0) / (over * 1000));
        b.style.opacity = String(next.fade === "dip" ? Math.max(0, t * 2 - 1) : t);
        if (next.fade === "dip") a.style.opacity = String(Math.max(0, 1 - t * 2));
        a.volume = 1 - t;
        b.volume = t;
        if (t < 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      els.forEach((v) => (v.pause(), v.removeAttribute("src"), v.load()));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, file, onEnd, run]);

  return (
    <div className={cn("relative aspect-[768/448] w-full overflow-hidden rounded-lg border bg-black", props.className)}>
      <video ref={one} data-play-group="reel" playsInline preload="auto" className="absolute inset-0 size-full object-contain" style={{ opacity: 0 }} />
      <video ref={two} data-play-group="reel" playsInline preload="auto" className="absolute inset-0 size-full object-contain" style={{ opacity: 0 }} />
      <span className="absolute top-1.5 left-1.5 z-10 rounded-full border bg-background/80 px-1.5 font-mono text-[10px] leading-4 text-foreground">{now ?? "end"}</span>
      {!now && (
        <button type="button" onClick={() => setRun((n) => n + 1)} className="absolute inset-0 z-10 flex items-center justify-center font-mono text-xs text-foreground">
          Play again
        </button>
      )}
    </div>
  );
}
