"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CameraPath } from "@/features/scene/components/camera-path";
import { assetReady } from "@/features/scene/components/scene-assets";
import { StageScene, useStageEdits } from "@/features/scene/components/stage-scene";
import { CameraSection } from "@/features/scene/components/camera-section";
import { StageViewer, type StageLook } from "@/features/scene/components/stage-viewer";
import { finishedPoses, fileUrl, urlsOf } from "@/lib/stage-context";
import { DEFAULT_MOVE, cardAt, clampWalk, presetMove, frameCount, inside, momentsOf, placeAt, poses, tooClose, type CameraMove, type Mark, type Moment, type Vec } from "@/lib/camera";
import { saveMoments } from "../actions/moments";
import { Compass, Eye, Map as MapIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { HandleInput } from "./handle-input";
import { MomentsBar } from "./moments-bar";
import { publishMove } from "../live-move";
import { SHOT_TYPES } from "../state";
import type { ThumbStage } from "./option-cards";
import type { Block, CharacterPose, SceneAsset, SetData, StageData } from "@/lib/store";

// Where camera mode's camera is and looks, every frame, for Take shot.
function CameraProbe(props: { report: (v: { from: Vec; look: Vec }) => void }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target?: THREE.Vector3 } | null;
  useFrame(() => {
    const look = controls?.target ?? camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(3).add(camera.position);
    props.report({ from: [camera.position.x, camera.position.y, camera.position.z], look: [look.x, look.y, look.z] });
  });
  return null;
}

// What the character does, shared with the shot page so the strip on the picture reads and writes it.
const BEATS = [
  { id: "start", label: "First", placeholder: "stands still, breathing slowly" },
  { id: "then", label: "As the camera moves", placeholder: "turns their head toward the camera" },
  { id: "end", label: "By the end", placeholder: "narrows their eyes, shoulders tense" },
] as const;
type BeatId = (typeof BEATS)[number]["id"];
// shot is the one Shot button of the shot, kept by the shot page and worn by the picture.
// count is how many takes one Shot makes, picked right beside it; cost says how long they take.
// missing is the one line of what it still needs (state.ts shootMissing); it locks the button.
export type ShotState = { label: string; busy: boolean; disabled: boolean; missing?: string | null; title: string; onShot: () => void; onDraft: () => void; draftTitle: string; count: number; onCount: (n: number) => void; cost: string };
// advanced is the shot's one Advanced fold: the three beats, the camera's More, Fly, moments and
// Shoot the pair here; onAdvanced opens or closes it from the picture.
// onCamera hands the composer (shot-row.tsx) what only the picture holds: the shot's assets for its
// @ list, and the preset the camera wears with a way to pick another. onBlock hands Shoot the one line of
// what the keys hold it back for (a painted key that shows someone who is off), null when nothing.
// composer is the shot row (shot-row.tsx: the action and its Who, Size, Camera and Says chips),
// docked directly under the stage.
export type CameraBridge = { assets: SceneAsset[]; preset?: string; ready: boolean; apply: (id: string) => void; thumbs: ThumbStage | null; stage: string }; // stage: the saved move and props, a version for the paint line
export const ShotFrameContext = createContext<{ beats: Record<BeatId, string>; advanced?: boolean; onAdvanced?: (open: boolean) => void; setBeat: (id: BeatId, v: string) => void; shot: ShotState; onCamera?: (c: CameraBridge) => void; onBlock?: (why: string | null) => void; composer?: React.ReactNode; locked?: boolean } | null>(null);

// The strip on the picture: start pose, the three lines, end pose. A line edits in place and frames
// the end it belongs to (the first line the start, the last the end; the middle keeps the end shown).
// The start pose is picked on the shot row under the picture, the end pose here.
type PoseChoice = { id: string; label: string; src?: string };
function Strip(props: { assets: SceneAsset[]; fileUrl: (f: string) => string; end: 0 | 1; onEnd: (e: 0 | 1) => void; start: string; finish: string; choices: PoseChoice[]; current: [string, string]; onPose: (e: 0 | 1, id: string) => void }) {
  const frame = useContext(ShotFrameContext)!;
  const [editing, setEditing] = useState<BeatId | null>(null);
  const [picking, setPicking] = useState<0 | 1 | null>(null);
  // A pose cell frames its end and opens the sheet pictures to pick that end's pose from, once.
  const pose = (label: string, on: boolean, title: string, e: 0 | 1) => (
    <div className="relative flex shrink-0">
      <button
        type="button"
        aria-pressed={on}
        aria-expanded={e ? picking === e : undefined}
        onClick={() => {
          props.onEnd(e);
          setPicking(picking === e || !e || !props.choices.length ? null : e);
        }}
        className="flex flex-col items-start rounded-md border bg-background/80 px-2 py-1 text-left text-xs backdrop-blur aria-pressed:border-primary"
      >
        <span className="text-[10px] text-muted-foreground">{title}</span>
        <span>{label}</span>
      </button>
      {picking === e && (
        <div role="listbox" aria-label={`${title} from the sheet`} className={cn("absolute bottom-full mb-1.5 flex max-w-[60vw] gap-1.5 overflow-x-auto rounded-md border bg-background/90 p-1.5 backdrop-blur", e ? "right-0" : "left-0")}>
          {[{ id: "", label: "As designed" } as PoseChoice, ...props.choices].map((c) => (
            <button key={c.id || "designed"} type="button" role="option" aria-selected={props.current[e] === c.id} onClick={() => (props.onPose(e, c.id), setPicking(null))} className="flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-md border p-1 text-[10px] aria-selected:border-primary">
              {c.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.src} alt="" className="aspect-square w-full rounded object-contain" />
              ) : (
                <span className="aspect-square w-full rounded bg-muted" />
              )}
              <span className="w-full truncate text-center">{c.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
  return (
    <div className="absolute inset-x-2 bottom-2 z-20 flex items-stretch gap-1.5" role="group" aria-label="The shot, start to end">
      {pose(props.start, props.end === 0, "Start pose", 0)}
      {(frame.advanced ? BEATS : [{ ...BEATS[0], label: "What happens" }]).map((b) => (
        <div key={b.id} className="min-w-0 flex-1 rounded-md border bg-background/80 px-2 py-1 text-xs backdrop-blur">
          <span className="block text-[10px] text-muted-foreground">{b.label}</span>
          {editing === b.id ? (
            <HandleInput autoFocus aria-label={b.label} value={frame.beats[b.id]} maxLength={300} placeholder={b.placeholder} assets={props.assets} fileUrl={props.fileUrl} onValue={(v) => frame.setBeat(b.id, v)} onBlur={() => setEditing(null)} onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && setEditing(null)} className="h-6 px-1 text-xs" />
          ) : (
            <button
              type="button"
              title={frame.beats[b.id] || b.placeholder}
              onClick={() => {
                setEditing(b.id);
                if (b.id !== "then") props.onEnd(b.id === "end" ? 1 : 0);
              }}
              className={cn("block w-full truncate text-left", !frame.beats[b.id] && "text-muted-foreground")}
            >
              {frame.beats[b.id] || b.placeholder}
            </button>
          )}
        </div>
      ))}
      {pose(props.finish, props.end === 1, "End pose", 1)}
    </div>
  );
}

// One picture to pick on the shot row (a pose's front view, a painted expression), or a word when
// there is no picture.
export function PickThumb(props: { label: string; src?: string; on: boolean; onPick: () => void; title?: string }) {
  return (
    <button type="button" aria-pressed={props.on} title={props.title ?? props.label} onClick={props.onPick} className="flex w-14 shrink-0 flex-col items-center gap-0.5 rounded-md border p-1 text-[10px] transition-colors hover:border-ring/60 aria-pressed:border-primary aria-pressed:text-primary">
      {props.src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={props.src} alt="" className="aspect-square w-full rounded bg-muted object-contain" />
      ) : (
        <span className="aspect-square w-full rounded bg-muted" />
      )}
      <span className="w-full truncate text-center">{props.label}</span>
    </button>
  );
}

const near = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[2] - b[2]);

// The active shot's camera (decision 0011): the Scene's stage with the character standing where
// the Scene put them, and this shot's framing, move and walk. Overview shows the path with a gizmo
// on each end and on the walk; Play flies it. Each shot keeps its own; saved as it is tuned.
export function ShotCamera(props: { projectId: string; set: SetData | null; placement: StageData | null; camera: CameraMove | null; blocks: Block[]; assets: SceneAsset[]; poses: CharacterPose[]; noMain?: boolean }) {
  const s = props.set;
  const fill = s?.stage && s.stage.image === s.image ? s.stage.fill : undefined;
  const cam = fill?.camera;
  // The stage is editable here too (decision 0013): a click or double-click picks a character, an
  // object or a block, the gizmo moves it, and it is saved for the whole scene.
  const edits = useStageEdits(props.projectId, props.placement?.at ? { at: props.placement.at, height: props.placement.height, turn: props.placement.turn } : null, props.assets, props.blocks);
  const { main: liveMain, assets: liveAssets } = edits;
  const [free, setFree] = useState(false);
  const pl = useMemo(() => (props.placement && liveMain ? { ...props.placement, at: liveMain.at, turn: liveMain.turn } : props.placement), [props.placement, liveMain]);
  const ready = !!cam?.floor && !!pl?.at;
  const [move, setMove] = useState<CameraMove>(props.camera ? { ...props.camera, seconds: Math.min(5, props.camera.seconds) } : DEFAULT_MOVE);
  // Moments and poses saved elsewhere (the key strip's + and x, Pose in key 1 on the Who chip) come
  // back in props: take them on, or the picture shows the old pose, Paint key 1 paints it (it draws
  // this move, live-move.ts) and the next save puts it back.
  const saved = JSON.stringify([props.camera?.moments ?? null, props.camera?.pose ?? null, props.camera?.poseThen ?? null]);
  const [seenSaved, setSeenSaved] = useState(saved);
  if (seenSaved !== saved) {
    setSeenSaved(saved);
    if (saved !== JSON.stringify([move.moments ?? null, move.pose ?? null, move.poseThen ?? null])) setMove({ ...move, moments: props.camera?.moments, pose: props.camera?.pose, poseThen: props.camera?.poseThen });
  }
  // The capture (Paint key 1, Record the move) draws this move, not the one last saved.
  useEffect(() => publishMove(props.projectId, move), [props.projectId, move]);
  const [overview, setOverview] = useState(false);
  const [look, setLook] = useState<StageLook>("painting"); // the fill as painted, or the clay guide
  // The expert controls (More) are the shot's Advanced fold when the shot page holds one; it opens by
  // itself when the shot already uses moments.
  const frameCtx = useContext(ShotFrameContext);
  // While keys or the clay clip are made from this stage, what changes the shot waits (the camera,
  // the gizmo, poses, moments); the view and shading (Lens, Overview, Fly, Painting, Clay) do not.
  const locked = !!frameCtx?.locked;
  const inFrame = !!frameCtx;
  const [ownMore, setOwnMore] = useState(!!props.camera?.moments?.length);
  const more = frameCtx ? !!frameCtx.advanced : ownMore;
  const setMore = (on: boolean) => (frameCtx?.onAdvanced ? frameCtx.onAdvanced(on) : setOwnMore(on));
  const openFold = frameCtx?.onAdvanced;
  const hasMoments = !!props.camera?.moments?.length;
  useEffect(() => {
    if (hasMoments) openFold?.(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [playing, setPlaying] = useState(false);
  const live = useRef<Vec | null>(null); // where the character stands this frame, when they walk
  const setLive = useCallback((at: Vec | null) => void (live.current = at), []);
  const path = useMemo(() => {
    if (!ready) return null;
    const ps = poses(cam!, { at: pl!.at!, height: pl!.height, turn: pl!.turn }, move, liveAssets);
    const who = { at: pl!.at!, height: pl!.height, turn: pl!.turn };
    return { poses: ps, inside: ps.map((p) => inside(cam!, p.position)), close: tooClose(ps, who, move) };
  }, [ready, cam, pl, move, liveAssets]);
  const pick = (m: CameraMove) => {
    setPlaying(false);
    setMove(m);
  };
  const view = (on: boolean) => {
    setPlaying(false);
    setFree(false);
    setOverview(on);
  };
  const urls = (c: Partial<Record<string, string>>) => urlsOf(props.projectId, c);
  const preset = (id: string, side?: 1 | -1) => {
    const p = SHOT_TYPES.find((x) => x.id === id);
    if (p && ready) pick({ ...presetMove(cam!, { at: pl!.at!, height: pl!.height, turn: pl!.turn }, p, side ?? move.side ?? 1), subject: move.subject, pose: move.pose, focus: move.focus });
  };
  const presetRef = useRef(preset);
  useEffect(() => void (presetRef.current = preset));
  const onCamera = frameCtx?.onCamera;
  // The Size and Camera thumbs are drawn from the saved stage and placement (option-cards.tsx).
  const thumbs = useMemo<ThumbStage | null>(
    () => (fill && cam?.floor && props.placement?.at ? { projectId: props.projectId, mesh: fill.mesh, camera: cam, cutouts: urlsOf(props.projectId, props.placement.cutouts), placement: props.placement, blocks: props.blocks, assets: props.assets, noMain: props.noMain } : null),
    [fill, cam, props.projectId, props.placement, props.blocks, props.assets, props.noMain],
  );
  const stage = JSON.stringify([props.camera ?? null, props.assets.map((a) => [a.id, a.at ?? null])]);
  useEffect(() => {
    onCamera?.({ assets: props.assets, preset: move.preset, ready, apply: (id) => presetRef.current(id), thumbs, stage });
  }, [onCamera, props.assets, move.preset, ready, thumbs, stage]);
  // Finished poses only (all four views cut out); the card wears the shot's first pose here.
  const ready4 = finishedPoses(props.poses);

  // Key moments (decision 0013): the picked one poses the stage; the gizmo moves whoever is picked
  // for that moment only; Take shot stores camera mode's view as its camera.
  const ms = momentsOf(move);
  const n = frameCount(move.seconds);
  const [sel, setSel] = useState<number | null>(null);
  // The fold closed (here or on the shot row): leave Fly and the picked moment.
  const [wasMore, setWasMore] = useState(more);
  if (wasMore !== more) {
    setWasMore(more);
    if (!more) {
      setFree(false);
      setSel(null);
    }
  }
  const moment = sel !== null ? ms[sel] ?? null : null;
  const [end, setEnd] = useState<0 | 1>(0); // the end the picture shows when no moment is picked
  const frame = moment?.frame ?? (end ? n - 1 : 0);
  const probe = useRef<{ from: Vec; look: Vec } | null>(null);
  const report = useCallback((v: { from: Vec; look: Vec }) => void (probe.current = v), []);
  const saving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setMoments = (next: Moment[]) => {
    pick({ ...move, moments: next.length ? next : undefined });
    if (saving.current) clearTimeout(saving.current);
    saving.current = setTimeout(() => void saveMoments(props.projectId, next).catch(() => {}), 400);
  };
  const who = (id: string) => (id === "main" ? "The character" : (props.assets.find((a) => a.id === id)?.name ?? id));
  const placed = liveAssets.filter((a) => a.at);
  const marksAt = (f: number): Moment["marks"] => ({
    ...(pl?.at ? { main: (({ at, turn }) => ({ at, turn }))(placeAt(move, "main", { at: pl.at, turn: pl.turn }, f)) } : {}),
    ...Object.fromEntries(placed.map((a) => [a.id, (({ at, turn }) => ({ at, turn }))(placeAt(move, a.id, { at: a.at!, turn: a.turn }, f))])),
  });
  const block = () => {
    if (!path) return;
    const shot = (f: number) => ({ from: path.poses[f].position, look: path.poses[f].target });
    setMoments([{ frame: 0, camera: shot(0), marks: marksAt(0) }, { frame: n - 1, camera: shot(n - 1), marks: marksAt(n - 1) }]);
    setSel(0);
  };
  const add = () => {
    if (!path || ms.length < 2) return;
    const i = sel !== null && sel < ms.length - 1 ? sel : ms.length - 2;
    const f = Math.round((ms[i].frame + ms[i + 1].frame) / 16) * 8;
    if (f <= ms[i].frame || f >= ms[i + 1].frame) return;
    const next = [...ms.slice(0, i + 1), { frame: f, camera: { from: path.poses[f].position, look: path.poses[f].target }, marks: marksAt(f) }, ...ms.slice(i + 1)];
    setMoments(next);
    setSel(i + 1);
  };
  const mark = (id: string, patch: { at?: Vec; turn?: number; pose?: string }) =>
    sel !== null && setMoments(ms.map((x, i) => (i === sel ? { ...x, marks: { ...x.marks, [id]: { ...x.marks[id], ...patch } } } : x)));
  // No moment picked but the moments place this one: the picture shows their marks, not the scene's
  // spot, so a drag that only moved the spot left it standing still under the gizmo. The drag moves
  // its whole track instead (every mark by the same step and turn); the scene keeps its spot.
  const tracked = (id: string) => ms.some((x) => x.marks[id]?.at || x.marks[id]?.turn !== undefined);
  const shift = (id: string, shown: { at: Vec; turn: number }, at: Vec, turn: number) => {
    const d: Vec = [at[0] - shown.at[0], at[1] - shown.at[1], at[2] - shown.at[2]];
    const dt = turn - shown.turn;
    if (!d.some(Boolean) && !dt) return;
    const step = (k: Mark): Mark => ({ ...k, ...(k.at && { at: [k.at[0] + d[0], k.at[1] + d[1], k.at[2] + d[2]] as Vec }), ...(k.turn !== undefined && { turn: k.turn + dt }) });
    setMoments(ms.map((x) => (x.marks[id] ? { ...x, marks: { ...x.marks, [id]: step(x.marks[id]) } } : x)));
  };
  const warnings = ms.slice(1).flatMap((b, j) => {
    const a = ms[j];
    return Object.keys({ ...a.marks, ...b.marks }).flatMap((id) => {
      const p = placeAt(move, id, { at: [0, 0, 0], turn: 0 }, a.frame);
      const q = placeAt(move, id, { at: [0, 0, 0], turn: 0 }, b.frame);
      const d = near(p.at, q.at);
      const secs = (b.frame - a.frame) / 24;
      return d > 1.5 * Math.max(1, secs) ? [`${who(id)} moves ${d.toFixed(1)} m in ${secs.toFixed(1)} s between moments ${j + 1} and ${j + 2}: add a moment between, or LTX may smear the move.`] : [];
    });
  });
  const shownMain = pl?.at ? placeAt(move, "main", { at: pl.at, turn: pl.turn }, frame) : null;
  const shownAssets = liveAssets.map((a) => (a.at ? { ...a, ...(({ at, turn }) => ({ at, turn }))(placeAt(move, a.id, { at: a.at, turn: a.turn }, frame)) } : a));
  // Shot view: a selected moment's camera, else the shot's own first frame (its framing and start),
  // not the painting's camera (which showed whatever framing was chosen: 05_submit Chrome test).
  const first = path?.poses[end ? n - 1 : 0] ?? path?.poses[0];
  const posed =
    overview || free || playing ? undefined : sel !== null && moment?.camera ? { position: moment.camera.from, target: moment.camera.look, n: sel } : first ? { position: first.position, target: first.target, n: -1 - end } : undefined;

  // The pose each end wears (moments, when blocked, set it on the first and last one).
  const endPose = (e: 0 | 1): string | undefined => {
    if (ms.length) return ms[e ? ms.length - 1 : 0].marks.main?.pose || undefined;
    return e ? (move.poseThen === "designed" ? undefined : (move.poseThen ?? move.pose)) : move.pose;
  };
  const setPose = (e: 0 | 1, id: string) => {
    if (ms.length) return setMoments(ms.map((x, i) => (i === (e ? ms.length - 1 : 0) ? { ...x, marks: { ...x.marks, main: { ...x.marks.main, pose: id } } } : x)));
    if (!e) return pick({ ...move, pose: id || undefined });
    pick({ ...move, poseThen: id === (move.pose ?? "") ? undefined : id || "designed" });
  };
  const poseName = (id?: string) => (id ? (ready4.find((p) => p.id === id)?.label ?? "As designed") : "As designed");
  const viewer = ready && path && (
    <div data-tour="stage-viewer" className="relative aspect-[7/4] max-w-[calc((100svh-15rem)*7/4)] overflow-hidden rounded-lg border">
      <StageViewer mesh={fileUrl(props.projectId, fill!.mesh)} camera={cam} filled look={look} overview={overview && !free} free={free} pose={posed} className="absolute inset-0">
        {free && <CameraProbe report={report} />}
        <StageScene
          projectId={props.projectId}
          blocks={edits.blocks}
          assets={shownAssets}
          main={props.noMain ? null : { cutouts: cardAt(move, frame, urls(pl!.cutouts), ready4.map((p) => ({ id: p.id, cutouts: urls(p.cutouts) }))), at: shownMain!.at, height: pl!.height, turn: shownMain!.turn, live }}
          picked={edits.picked}
          onPick={playing ? undefined : edits.setPicked}
          onMoveMain={locked ? undefined : sel !== null ? (at, turn) => mark("main", { at, turn }) : tracked("main") ? (at, turn, height) => {
            shift("main", shownMain!, at, turn);
            if (pl && height !== pl.height) edits.onMoveMain(pl.at!, pl.turn, height);
          } : edits.onMoveMain}
          onMoveAsset={locked ? undefined : sel !== null ? (id, at, turn) => mark(id, { at, turn }) : (id, at, turn, height) => {
            if (!tracked(id)) return edits.onMoveAsset(id, at, turn, height);
            const shown = shownAssets.find((a) => a.id === id);
            const base = liveAssets.find((a) => a.id === id);
            if (shown?.at) shift(id, { at: shown.at, turn: shown.turn }, at, turn);
            if (base?.at && height !== base.height) edits.onMoveAsset(id, base.at, base.turn, height);
          }}
          onMoveBlock={edits.onMoveBlock}
        />
        <CameraPath
          poses={path.poses}
          inside={path.inside}
          overview={overview}
          playing={playing}
          onDone={() => setPlaying(false)}
          onStart={(from: Vec) => pick({ ...move, framing: "free", from })}
          onEnd={(to: Vec) => pick({ ...move, to })}
          onWalk={(to: Vec) => move.walk && pick({ ...move, walk: { ...move.walk, to: clampWalk(move.walk.from, to) } })}
          onLive={setLive}
        />
      </StageViewer>
      {/* Consolidated top glass pill bar for camera view and shading */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 rounded-full border bg-background/80 p-1 text-xs backdrop-blur shadow-sm">
        {/* Camera mode group */}
        <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Camera view">
          <button
            type="button"
            role="radio"
            aria-checked={!overview && !free}
            onClick={() => {
              setPlaying(false);
              setFree(false);
              setOverview(false);
            }}
            className={cn(
              "flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
              !overview && !free ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
            )}
            title="Through the directed camera lens"
          >
            <Eye className="size-3.5" />
            <span>Lens</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={overview && !free}
            onClick={() => {
              setPlaying(false);
              setFree(false);
              setOverview(true);
            }}
            className={cn(
              "flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
              overview && !free ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
            )}
            title="Overview from above the set with camera path"
          >
            <MapIcon className="size-3.5" />
            <span>Overview</span>
          </button>
          {more && (
            <button
              type="button"
              role="radio"
              aria-checked={free}
              onClick={() => {
                setPlaying(false);
                setOverview(false);
                setFree(!free);
              }}
              className={cn(
                "flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors",
                free ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              )}
              title="Fly camera freely to compose"
            >
              <Compass className="size-3.5" />
              <span>Fly</span>
            </button>
          )}
        </div>

        <span className="h-3.5 w-px bg-border/70" />

        {/* Shading group */}
        <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Shading style">
          {(["painting", "guide"] as const).map((x) => (
            <button
              key={x}
              type="button"
              role="radio"
              aria-checked={look === x}
              onClick={() => setLook(x)}
              className={cn(
                "rounded-full px-2 py-0.5 font-medium transition-colors text-[11px]",
                look === x ? "bg-primary/20 text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
              )}
              title={x === "painting" ? "Concept painting texture" : "Clay geometry guide with grid"}
            >
              {x === "painting" ? "Painting" : "Clay"}
            </button>
          ))}
        </div>
      </div>
      {edits.error && <p className="absolute bottom-20 left-2 z-20 rounded bg-background/80 px-2 py-1 text-xs text-destructive">{edits.error}</p>}
      <fieldset disabled={locked} className="contents" title={locked ? "The frames are being made from these settings" : undefined}>
      <CameraSection
        projectId={props.projectId}
        move={move}
        onMove={pick}
        start={path?.poses[0].position ?? null}
        subject={ready ? { at: pl!.at!, height: pl!.height, turn: pl!.turn } : null}
        subjects={[{ id: "main", label: "The character" }, ...edits.assets.filter((a) => a.at && assetReady(a)).map((a) => ({ id: a.id, label: a.name })), { id: "none", label: "Nothing (free)" }]}
        outside={path ? path.inside.filter((x) => !x).length : 0}
        close={path?.close ?? -1}
        playing={playing}
        onPlay={setPlaying}
        ready={ready}
        presets={SHOT_TYPES}
        onPreset={preset}
        more={more}
        onMore={setMore}
        extra={
          frameCtx && (
            <>
              {frameCtx.shot.missing && !frameCtx.shot.busy && (
                <span role="status" className="flex h-8 items-center rounded-md border bg-background/80 px-2 text-xs text-muted-foreground backdrop-blur">
                  {frameCtx.shot.missing}
                </span>
              )}
            </>
          )
        }
      />
      </fieldset>
    </div>
  );

  return (
    <div id="camera" className="nifl-enter flex flex-col gap-3">
      {!ready && <p className="text-sm text-muted-foreground">Stand the character on the stage in Scene first: every move is aimed at them.</p>}
      {!viewer && frameCtx?.composer}
      {viewer && (
          <>
            {viewer}
            {frameCtx?.composer}
            <fieldset disabled={locked} className="contents">
            {inFrame && !props.noMain && (
              // The shot row: the pose Key 1 wears (the card on the stage and the shot's sheet both
              // read it); the face is on the Who chip above (shot-row.tsx).
              <div className="flex flex-wrap items-start gap-x-6 gap-y-2" role="group" aria-label="Pose">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Pose</span>
                  <div className="flex gap-1.5 overflow-x-auto" role="group" aria-label="Pose">
                    {[{ id: "", label: "As designed" } as PoseChoice, ...ready4.map((p) => ({ id: p.id, label: p.label, src: urls(p.views).front }))].map((c) => (
                      <PickThumb key={c.id || "designed"} label={c.label} src={c.src ?? urls(pl?.cutouts ?? {}).front} on={(endPose(0) ?? "") === c.id} onPick={() => (setSel(null), setEnd(0), setPose(0, c.id))} />
                    ))}
                  </div>
                </div>
              </div>
            )}
            {more && <MomentsBar
              moments={ms}
              frames={n}
              picked={sel}
              onPick={setSel}
              onBlock={block}
              onAdd={add}
              onDelete={(i) => (setMoments(ms.filter((_, j) => j !== i)), setSel(null))}
              onFrame={(i, f) => setMoments(ms.map((x, j) => (j === i ? { ...x, frame: Math.min(ms[i + 1].frame - 8, Math.max(ms[i - 1].frame + 8, f)) } : x)))}
              canShot={free && sel !== null}
              onShot={() => probe.current && sel !== null && setMoments(ms.map((x, i) => (i === sel ? { ...x, camera: { ...probe.current! } } : x)))}
              warnings={warnings}
            />}
            </fieldset>
          </>
      )}
    </div>
  );
}
