"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { KeyCapture } from "@/features/scene/components/key-capture";
import { DEFAULT_MOVE, SIZES, poses, presetMove, sizeMove, type SizeId, type Subject } from "@/lib/camera";
import { sceneKeyFrom } from "@/lib/progress";
import type { StageCamera } from "@/lib/stage-fill";
import { fileUrl } from "@/lib/stage-context";
import type { Block, SceneAsset, StageData, ViewId } from "@/lib/store";
import { cn } from "@/lib/utils";
import { saveThumb, thumbsFor } from "../actions/thumbs";
import { SHOT_TYPES } from "../state";

// A thumb is the 768x448 capture (key-capture.tsx) scaled down to this, the shot's own 7:4.
const W = 320;
const H = 187;
const LOOP = 8; // frames in a move's loop
const FPS = 8; // the loop plays at this rate on hover

type Pose = { position: [number, number, number]; target: [number, number, number]; at?: [number, number, number] };
type Option = { id: string; poses: Pose[] };
// What a thumb is drawn from: the saved stage and placement (ShotCamera hands it over), not the
// live drag, so a move in progress does not remake them.
export type ThumbStage = {
  projectId: string;
  mesh: string;
  camera: StageCamera;
  cutouts: Partial<Record<ViewId, string>>;
  placement: StageData;
  blocks: Block[];
  assets: SceneAsset[];
  noMain?: boolean;
};

// Each Size at its first frame, each Camera preset as LOOP frames spread over the move. Over-the-
// shoulder stands behind the first other character on the stage, on the main one (a close-up when
// nobody else is there), as shots.ts makes it.
function optionsOf(s: ThumbStage): Option[] {
  const pl = s.placement;
  const who: Subject = { at: pl.at!, height: pl.height, turn: pl.turn };
  const other = s.assets.find((a) => a.kind === "character" && a.at);
  const sizes = SIZES.map((z): Option => {
    const pair = z.id === "over-shoulder" && other ? { speaker: "main", at: who, listener: { at: other.at!, height: other.height, turn: other.turn } } : undefined;
    return { id: `size-${z.id}`, poses: [poses(s.camera, who, sizeMove(z.id, pair), s.assets)[0]] };
  });
  const moves = SHOT_TYPES.map((p): Option => {
    const ps = poses(s.camera, who, presetMove(s.camera, who, p), s.assets);
    return { id: `move-${p.id}`, poses: Array.from({ length: LOOP }, (_, i) => ps[Math.round((i * (ps.length - 1)) / (LOOP - 1))]) };
  });
  return [...sizes, ...moves];
}

async function shrink(b: Blob) {
  const img = await createImageBitmap(b);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  c.getContext("2d")!.drawImage(img, 0, 0, W, H);
  img.close();
  return new Promise<Blob>((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error("The browser could not shrink the thumb."))), "image/jpeg", 0.82));
}

// The thumbs for this stage: the ones saved under its key at once, the rest captured off screen one
// option at a time (a view that sees mostly outside the stage is left without one) and saved.
// Made once per stage key: a new stage, placement, block or object makes them again.
export function useOptionThumbs(stage: ThumbStage | null) {
  const key = stage?.placement.at ? sceneKeyFrom(DEFAULT_MOVE, stage.placement.at, stage.placement.height, stage.mesh, stage.placement.turn, stage.blocks, stage.assets, stage.placement.source, !stage.noMain) : null;
  const [made, setMade] = useState<{ key: string; files: Record<string, string[]>; failed: string[] } | null>(null);
  useEffect(() => {
    if (!stage || !key) return;
    let live = true;
    thumbsFor(stage.projectId, key).then((files) => live && setMade({ key, files, failed: [] }), () => {});
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage?.projectId, key]);
  const current = made && made.key === key ? made : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const options = useMemo(() => (stage && key ? optionsOf(stage) : []), [key]);
  const next = current ? options.find((o) => !current.files[o.id] && !current.failed.includes(o.id)) : undefined;
  const busy = useRef(false);
  const done = (id: string, files: string[] | null) => {
    busy.current = false;
    setMade((m) => (m && m.key === key ? (files ? { ...m, files: { ...m.files, [id]: files } } : { ...m, failed: [...m.failed, id] }) : m));
  };
  const capture =
    stage && key && next ? (
      <KeyCapture
        key={`${key}:${next.id}`}
        mesh={fileUrl(stage.projectId, stage.mesh)}
        camera={stage.camera}
        cutouts={stage.cutouts}
        noMain={stage.noMain}
        at={stage.placement.at!}
        height={stage.placement.height}
        turn={stage.placement.turn}
        blocks={stage.blocks}
        assets={stage.assets}
        projectId={stage.projectId}
        poses={next.poses}
        onError={() => done(next.id, null)}
        onDone={async (blobs) => {
          if (busy.current) return;
          busy.current = true;
          try {
            const form = new FormData();
            for (const [i, b] of (await Promise.all(blobs.map(shrink))).entries()) form.append(`frame${i}`, b, `frame${i}.jpg`);
            done(next.id, await saveThumb(stage.projectId, key, next.id, form));
          } catch {
            done(next.id, null);
          }
        }}
      />
    ) : null;
  const url = (f: string) => fileUrl(stage?.projectId ?? "", f);
  return { capture, frames: (id: string) => (current?.files[id] ?? []).map(url), drawing: (id: string) => !current || next?.id === id || (!current.files[id] && !current.failed.includes(id)) };
}

type Thumbs = ReturnType<typeof useOptionThumbs>;

function Still(props: { src?: string; drawing: boolean }) {
  return (
    <div className="relative aspect-[7/4] w-full overflow-hidden rounded-sm bg-muted">
      {props.src ? <img src={props.src} alt="" className="size-full object-cover" /> : props.drawing && <span className="absolute inset-0 animate-pulse bg-muted-foreground/10" />}
    </div>
  );
}

// Size: Long, Mid, Close-up, Over-the-shoulder, each a card with this stage and character at it.
export function SizeCards(props: { thumbs: Thumbs; value: SizeId | ""; onPick: (s: SizeId) => void }) {
  return (
    <div className="grid w-72 grid-cols-2 gap-1.5">
      {SIZES.map((x) => (
        <button key={x.id} type="button" aria-pressed={props.value === x.id} onClick={() => props.onPick(x.id)} title={x.line} className="flex flex-col gap-1 rounded-md border p-1 text-left hover:border-ring/60 aria-pressed:border-primary">
          <Still src={props.thumbs.frames(`size-${x.id}`)[0]} drawing={props.thumbs.drawing(`size-${x.id}`)} />
          <span className="px-0.5 text-foreground">{x.label}</span>
        </button>
      ))}
    </div>
  );
}

// One move's tile: its first frame, the loop playing while the pointer or focus is on it.
function MoveTile(props: { frames: string[]; drawing: boolean; on: boolean; label: string; line: string; onPick: () => void }) {
  const [playing, setPlaying] = useState(false);
  const [i, setI] = useState(0);
  const n = props.frames.length;
  useEffect(() => {
    if (!playing || n < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % n), 1000 / FPS);
    return () => clearInterval(t);
  }, [playing, n]);
  const play = (on: boolean) => (setPlaying(on), setI(0));
  return (
    <button
      type="button"
      aria-pressed={props.on}
      onClick={props.onPick}
      onPointerEnter={() => play(true)}
      onPointerLeave={() => play(false)}
      onFocus={() => play(true)}
      onBlur={() => play(false)}
      title={props.line}
      className="flex flex-col gap-1 rounded-md border p-1 text-left hover:border-ring/60 aria-pressed:border-primary"
    >
      <div className="relative aspect-[7/4] w-full overflow-hidden rounded-sm bg-muted">
        {/* Every frame stays mounted so the loop does not wait on a fetch per frame. */}
        {props.frames.map((f, k) => (
          <img key={f} src={f} alt="" className={cn("absolute inset-0 size-full object-cover", k === (playing ? i : 0) ? "opacity-100" : "opacity-0")} />
        ))}
        {!n && props.drawing && <span className="absolute inset-0 animate-pulse bg-muted-foreground/10" />}
      </div>
      <span className="px-0.5 text-foreground">{props.label}</span>
    </button>
  );
}

// Camera: the presets as tiles that play the move on hover.
export function CameraTiles(props: { thumbs: Thumbs; value?: string; onPick: (id: string) => void }) {
  return (
    <div className="grid w-72 grid-cols-2 gap-1.5">
      {SHOT_TYPES.map((x) => (
        <MoveTile key={x.id} frames={props.thumbs.frames(`move-${x.id}`)} drawing={props.thumbs.drawing(`move-${x.id}`)} on={props.value === x.id} label={x.label} line={x.line} onPick={() => props.onPick(x.id)} />
      ))}
    </div>
  );
}
