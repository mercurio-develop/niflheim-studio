"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { KeyCapture } from "@/features/scene/components/key-capture";
import { saveCamera } from "@/features/scene/actions/camera";
import { Link2, Link2Off } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FadeImage } from "@/components/fade-image";
import { LoadingDots } from "@/components/loading-dots";
import { DEFAULT_MOVE, cardAt, frameCount, keyFrames, momentsOf, placeAt, poses, type CameraMove, type Moment } from "@/lib/camera";
import { sceneKeyFrom } from "@/lib/progress";
import type { Block, CharacterPose, Job, Keyframes, LayoutClip, SceneAsset, SeededFrom, SetData, StageData } from "@/lib/store";
import { continueFromPrevious, stopContinuing } from "../actions/continuity";
import { savedOff } from "../actions/shot";
import { saveMoments } from "../actions/moments";
import { ClayClip } from "./clay-clip";
import { KeyStrip } from "./key-strip";
import { useLiveMove } from "../live-move";

// The active shot's keyframes, made here from the Scene's stage, placement and camera move (moved
// from Scene, decision 0010): the stage is captured off screen at each key pose and painted.
export function ShotKeyframes(props: { projectId: string; set: SetData | null; placement: StageData | null; camera: CameraMove | null; keyframes: Keyframes | null; blocks: Block[]; assets: SceneAsset[]; poses: CharacterPose[]; job?: Job; continuity: { from: string; hasTake: boolean; seeded: SeededFrom | null } | null; layout: LayoutClip | null; layoutJob?: Job; beatsChanged?: boolean; noMain?: boolean; canCut?: boolean; others?: { id: string; name: string }[] }) {
  const s = props.set;
  const fill = s?.stage && s.stage.image === s.image ? s.stage.fill : undefined;
  const cam = fill?.camera;
  const at = props.placement?.at;
  // The viewer's move as it is now (live-move.ts), else the saved one.
  const live = useLiveMove(props.projectId);
  const move = live ?? props.camera ?? DEFAULT_MOVE;
  const path = useMemo(
    () => (cam?.floor && at && props.placement ? poses(cam, { at, height: props.placement.height, turn: props.placement.turn }, move, props.assets) : null),
    [cam, at, props.placement, move, props.assets],
  );
  if (!fill || !cam || !at || !path || !props.placement) {
    return <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">Build the scene first: a stage, the character standing in it and a camera move.</p>;
  }
  const urls = (c: Partial<Record<string, string>>) => Object.fromEntries(Object.entries(c).map(([v, f]) => [v, `/api/files/${props.projectId}/${f}`]));
  const cards = props.poses.map((p) => ({ id: p.id, cutouts: urls(p.cutouts) }));
  const key = sceneKeyFrom(move, at, props.placement.height, fill.mesh, props.placement.turn, props.blocks, props.assets, props.placement.source, !props.noMain);
  // The stage at frame f of the move: the camera, the character's pose and turn, every object's spot
  // (with key moments, the moment's).
  const poseAt = (f: number) => ({
    ...path[f],
    card: cardAt(move, f, urls(props.placement!.cutouts), cards),
    turn: placeAt(move, "main", { at, turn: props.placement!.turn }, f).turn,
    assets: props.assets.map((a) => (a.at ? { ...a, ...(({ at, turn }) => ({ at, turn }))(placeAt(move, a.id, { at: a.at, turn: a.turn }, f)) } : a)),
  });
  // The key strip's + and x: the keys become the move's moments at those frames, a new one with the
  // camera and everyone where the move has them there (lib/camera.ts keyFrames takes them from it).
  const setKeys = (frames: number[]) => {
    const ms = momentsOf(move);
    const withCamera = !ms.length || ms.some((x) => x.camera);
    const marksAt = (f: number): Moment["marks"] => {
      const main = placeAt(move, "main", { at, turn: props.placement!.turn }, f);
      return {
        ...(props.noMain ? {} : { main: { at: main.at, turn: main.turn, ...(main.pose && /^[a-z0-9]{0,16}$/.test(main.pose) ? { pose: main.pose } : {}) } }),
        ...Object.fromEntries(props.assets.filter((a) => a.at).map((a) => [a.id, (({ at, turn }) => ({ at, turn }))(placeAt(move, a.id, { at: a.at!, turn: a.turn }, f))])),
      };
    };
    const next = frames.map((f) => ms.find((x) => x.frame === f) ?? { frame: f, ...(withCamera ? { camera: { from: path[Math.min(f, path.length - 1)].position, look: path[Math.min(f, path.length - 1)].target } } : {}), marks: marksAt(f) });
    return saveMoments(props.projectId, next);
  };
  const base = {
    mesh: `/api/files/${props.projectId}/${fill.mesh}`,
    camera: cam,
    cutouts: urls(props.placement.cutouts),
    noMain: props.noMain,
    at,
    height: props.placement.height,
    turn: props.placement.turn,
    blocks: props.blocks,
    assets: props.assets,
  };
  return (
    <div className="flex flex-col gap-3">
      <ShotCapturer projectId={props.projectId} move={move} base={base} keys={keyFrames(move).map(poseAt)} clay={Array.from({ length: frameCount(move.seconds) }, (_, f) => poseAt(Math.min(f, path.length - 1)))} keysCurrent={!!props.keyframes && props.keyframes.key === key && props.keyframes.raw.length > 0 && (props.keyframes.full ?? props.keyframes.frames.at(-1)) === frameCount(move.seconds) - 1} clayCurrent={props.layout?.key === key && props.layout.frames === frameCount(move.seconds)} />
      {props.continuity && <Continue projectId={props.projectId} {...props.continuity} busy={props.job?.status === "running"} />}
      <KeyStrip
        projectId={props.projectId}
        others={props.others}
        keyframes={props.keyframes}
        current={!!props.keyframes && props.keyframes.key === key && !props.beatsChanged}
        beatsChanged={props.beatsChanged}
        canCut={props.canCut}
        frames={keyFrames(move)}
        length={frameCount(move.seconds)}
        job={props.job}
        who={key}
        onKeys={setKeys}
      />
      <ClayClip projectId={props.projectId} layout={props.layout} job={props.layoutJob} current={props.layout?.key === key} />
    </div>
  );
}

// What One Shoot (shot-step.tsx) asks of the stage: which captures are stale, and the captures
// themselves, drawn off screen here where the stage's props are. Registered while this panel is mounted.
export type Capturer = { keysCurrent: boolean; clayCurrent: boolean; capture: (what: "keys" | "clay") => Promise<Blob[]> };
let capturer: Capturer | null = null;
export const shotCapturer = () => capturer;
// Whether the stage can draw them now, for Shoot's Missing line (shot-step.tsx): it comes and goes with this panel.
const heard = new Set<() => void>();
const listen = (f: () => void) => (heard.add(f), () => void heard.delete(f));
export const useCanCapture = () => useSyncExternalStore(listen, () => !!capturer, () => false);

function ShotCapturer(props: { projectId: string; move: CameraMove; base: Omit<React.ComponentProps<typeof KeyCapture>, "projectId" | "poses" | "onDone" | "onError" | "clay" | "onFrame">; keys: React.ComponentProps<typeof KeyCapture>["poses"]; clay: React.ComponentProps<typeof KeyCapture>["poses"]; keysCurrent: boolean; clayCurrent: boolean }) {
  const [job, setJob] = useState<{ what: "keys" | "clay"; off: string[]; resolve: (b: Blob[]) => void; reject: (e: Error) => void } | null>(null);
  const { projectId, move } = props;
  useEffect(() => {
    capturer = {
      keysCurrent: props.keysCurrent,
      clayCurrent: props.clayCurrent,
      capture: async (what) => {
        // Saved first, so the server keys the same frames as the browser draws.
        if (what === "keys") await saveCamera(projectId, move);
        // Who is off as saved: a toggle just before Shoot is saved but not yet in these props.
        const off = await savedOff(projectId);
        return new Promise((resolve, reject) => setJob({ what, off, resolve, reject }));
      },
    };
    heard.forEach((f) => f());
    return () => {
      capturer = null;
      heard.forEach((f) => f());
    };
  }, [props.keysCurrent, props.clayCurrent, projectId, move]);
  if (!job) return null;
  const end = () => setJob(null);
  const on = (a: SceneAsset) => !job.off.includes(a.id);
  const poses = (job.what === "clay" ? props.clay : props.keys).map((p) => (p.assets ? { ...p, assets: p.assets.filter(on) } : p));
  return <KeyCapture {...props.base} noMain={props.base.noMain || job.off.includes("main")} assets={props.base.assets.filter(on)} projectId={props.projectId} poses={poses} clay={job.what === "clay"} onDone={(b) => (end(), job.resolve(b))} onError={(m) => (end(), job.reject(new Error(m)))} />;
}

// Continue from the shot before: its picked take's last frame becomes key 1 as it is, and the
// first moment puts everyone where that shot left them. Make the keyframes after it.
function Continue(props: { projectId: string; from: string; hasTake: boolean; seeded: SeededFrom | null; busy: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const act = (fn: () => Promise<unknown>) => start(() => fn().then(() => setError(null), (e: Error) => setError(e.message)));
  const s = props.seeded;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2">
      {s ? (
        <>
          <FadeImage src={`/api/files/${props.projectId}/${s.frame}`} alt={`Last frame of ${props.from}`} className="aspect-[768/448] w-24 rounded-sm border object-cover" />
          <p className="min-w-0 flex-1 text-sm">
            Continues {props.from}, take {s.take + 1}: key 1 is its last frame. <span className="text-muted-foreground">Shot paints the frames from it.</span>
          </p>
          <Button size="sm" variant="ghost" disabled={pending || props.busy} onClick={() => act(() => stopContinuing(props.projectId))}>
            <Link2Off data-icon="inline-start" />
            Start fresh
          </Button>
        </>
      ) : (
        <>
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{props.hasTake ? `Start this shot where ${props.from} ends: its last frame, everyone where they stood.` : `${props.from} has no take yet: shoot one to continue from it.`}</p>
          <Button size="sm" variant="outline" disabled={!props.hasTake || pending || props.busy} onClick={() => act(() => continueFromPrevious(props.projectId))}>
            {pending ? <LoadingDots /> : <Link2 data-icon="inline-start" />}
            Start where {props.from} ends
          </Button>
        </>
      )}
      {error && <p className="w-full text-sm text-destructive">{error}</p>}
    </div>
  );
}
