"use client";

import { memo, useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { BaseEdge, EdgeLabelRenderer, getStraightPath, Handle, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { Link2, Play, Plus, Square, Workflow } from "lucide-react";
import { JoinedPlayer, type JoinedClip } from "@/features/reel/components/joined-player";
import { SIZES } from "@/lib/camera";
import { cn } from "@/lib/utils";
import { chainNext, chainReel, chainShots, selectShot, type ChainLink, type ChainNode } from "../actions/shots";
import { State } from "./shot-list";

// Chain on or off, kept across shots like Board (selecting a shot remounts the step).
const KEY = "nifl-shot-chain";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const chainOn = () => localStorage.getItem(KEY) === "1";
const setChain = (on: boolean) => (localStorage.setItem(KEY, on ? "1" : "0"), listeners.forEach((l) => l()));
export const useChain = () => useSyncExternalStore(subscribe, chainOn, () => false);

export function ChainToggle(props: { disabled?: boolean }) {
  const on = useChain();
  return (
    <button type="button" aria-pressed={on} disabled={props.disabled} onClick={() => setChain(!on)} title="The shots as a chain A → B → C: each link the frame where one shot ends and the next begins" className={cn("flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors hover:border-ring/60 hover:text-foreground", on ? "border-ring/60 text-foreground" : "text-muted-foreground")}>
      <Workflow className="size-3" />
      Chain
    </button>
  );
}

type Ctx = { file: (f: string) => string; busy: boolean; run: (fn: () => Promise<unknown>) => void; projectId: string };
type ShotNode = Node<ChainNode & { ctx: Ctx }, "shot">;
type LinkEdge = Edge<ChainLink & { file: (f: string) => string; letters: [string, string] }, "link">;

const W = 224; // a node's width, px; the gap between nodes leaves room for the link's frame
const GAP = 120;

// A shot as a node: its letter and size, key 1, what happens as chips (and the pose), its @props,
// the chosen take and how far it got. + chains the next shot on it, a click opens it in the composer.
const ShotCard = memo(function ShotCard({ data: s }: NodeProps<ShotNode>) {
  const { file, busy, run, projectId } = s.ctx;
  return (
    <div style={{ width: W }} className={cn("flex flex-col gap-1.5 rounded-lg border bg-card p-2 text-xs text-card-foreground", s.active ? "border-ring" : "hover:border-ring/60")}>
      <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
      <div className="flex items-center gap-1.5">
        <span className="font-mono text-sm font-semibold text-foreground">{s.letter}</span>
        {s.size && <span className="shrink-0 rounded-full border px-1.5 font-mono text-[10px] leading-4">{SIZES.find((x) => x.id === s.size)?.label ?? s.size}</span>}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.name}</span>
        <State state={s.state} />
        <button type="button" disabled={busy || !s.takes} onClick={() => run(() => selectShot(projectId, s.id).then(() => chainNext(projectId)))} aria-label={`Chain next after ${s.letter}`} title={s.takes ? `A new shot after ${s.letter} that starts on the last frame of its take` : "Shoot a take first: the next shot starts on its last frame"} className="nodrag rounded-full border border-dashed p-0.5 text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50">
          <Plus className="size-3" />
        </button>
      </div>
      <button type="button" disabled={busy || s.active} onClick={() => run(() => selectShot(projectId, s.id))} aria-current={s.active || undefined} title={s.active ? "Open in the composer" : `Open ${s.letter} in the composer`} className="nodrag flex flex-col gap-1.5 text-left disabled:cursor-default">
        <span className="flex gap-1.5">
          <Frame src={s.key1 && file(s.key1)} label="Key 1" />
          <Frame src={s.chosen && file(s.chosen)} label={s.chosen ? "Chosen take" : "No take chosen"} right />
        </span>
        {(s.beats.length > 0 || s.pose) && (
          <span className="flex flex-wrap gap-1">
            {s.pose && <span className="rounded-full border border-ring/60 px-1.5 leading-4 text-foreground">{s.pose}</span>}
            {s.beats.map((b, i) => (
              <span key={i} title={b} className="max-w-full truncate rounded-full border px-1.5 leading-4">
                {b}
              </span>
            ))}
          </span>
        )}
        {s.props.length > 0 && <span className="truncate font-mono text-[10px] text-muted-foreground">{s.props.join(" ")}</span>}
        {!s.beats.length && !s.props.length && <span className="text-muted-foreground">Say what happens</span>}
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
    </div>
  );
});

// A picture in a node or on a link (right: a take's strip, cropped to its last frame).
function Frame(props: { src: string | null; label: string; right?: boolean; className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-1 flex-col gap-0.5", props.className)}>
      {props.src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={props.src} alt={props.label} className={cn("aspect-[768/448] w-full rounded-sm border bg-muted object-cover", props.right ? "object-right" : "object-left")} />
      ) : (
        <span aria-label={props.label} className="aspect-[768/448] w-full rounded-sm border border-dashed" />
      )}
      <span className="truncate font-mono text-[10px] text-muted-foreground">{props.label}</span>
    </span>
  );
}

const SEAM = { ready: "seam made", render: "seam to render" } as const;

// A link A → B: the boundary frame (A's chosen take's last frame, B's key 1 when B was chained
// from it) and how the two join in the reel. Dashed while A has no chosen take.
function LinkLine(props: EdgeProps<LinkEdge>) {
  const { sourceX, sourceY, targetX, targetY, data } = props;
  const [path, x, y] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  const waiting = !data?.strip;
  const [a, b] = data?.letters ?? ["", ""];
  const join = data ? (data.seam ? SEAM[data.seam] : data.join) : "";
  return (
    <>
      <BaseEdge path={path} style={{ stroke: waiting ? "var(--muted-foreground)" : "var(--foreground)", strokeWidth: 1.5, strokeDasharray: waiting ? "4 4" : undefined }} />
      <EdgeLabelRenderer>
        <div style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`, width: GAP - 16 }} className="nodrag nopan absolute flex flex-col items-center gap-0.5 rounded-md border bg-background p-1 text-center text-[10px] leading-3">
          {waiting ? (
            <span className="text-muted-foreground">choose a take in {a} first</span>
          ) : (
            <>
              <Frame src={data.frame ? data.file(data.frame) : data.strip && data.file(data.strip)} right={!data.frame} label={data.starts ? `${a} end = ${b} key 1` : `${a} end · ${b} starts elsewhere`} className="w-full" />
              <span className={cn("font-mono", data.seam === "render" ? "text-primary" : "text-muted-foreground")}>{join}</span>
            </>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { shot: ShotCard };
const edgeTypes = { link: LinkLine };
const cache = new Map<string, { nodes: ChainNode[]; links: ChainLink[] }>();

// The scene as linked shots A → B → C, left to right in the reel's order (chainShots). version:
// anything that changes what the shots show (a pick, a take, a new shot) loads them again.
export function ShotChain(props: { projectId: string; version: string; locked?: boolean }) {
  const [chain, setChainData] = useState(() => cache.get(props.projectId) ?? { nodes: [], links: [] });
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pending, start] = useTransition();
  const busy = pending || !!props.locked;
  useEffect(() => {
    let live = true;
    chainShots(props.projectId).then(
      (c) => (cache.set(props.projectId, c), live && setChainData(c)),
      () => {},
    );
    return () => void (live = false);
  }, [props.projectId, props.version]);

  const { nodes, edges } = useMemo(() => {
    const file = (f: string) => `/api/files/${props.projectId}/${f}`;
    const run = (fn: () => Promise<unknown>) => start(() => fn().then(() => setError(null), (e: Error) => setError(e.message)));
    const ctx: Ctx = { file, busy, run, projectId: props.projectId };
    const letter = new Map(chain.nodes.map((n) => [n.id, n.letter]));
    return {
      nodes: chain.nodes.map((n, i): ShotNode => ({ id: n.id, type: "shot", position: { x: i * (W + GAP), y: 0 }, data: { ...n, ctx } })),
      edges: chain.links.map((l): LinkEdge => ({ id: `${l.from}-${l.to}`, source: l.from, target: l.to, type: "link", data: { ...l, file, letters: [letter.get(l.from) ?? "", letter.get(l.to) ?? ""] } })),
    };
  }, [chain, busy, props.projectId]);

  return (
    <section aria-label="Chain" className="nifl-enter flex flex-col gap-1">
      <span className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
        <Link2 className="size-3" />
        Chain · {chain.nodes.map((n) => n.letter).join(" → ")}
        <PlayToggle on={playing} disabled={!chain.nodes.some((n) => n.state === "chosen")} onClick={() => setPlaying(!playing)} />
      </span>
      {playing && <ChainPlay projectId={props.projectId} version={props.version} />}
      <div className="h-72 rounded-lg border bg-background">
        {nodes.length > 0 && (
          <ReactFlow
            key={nodes.length}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={{ padding: 0.1, maxZoom: 1 }}
            minZoom={0.3}
            maxZoom={1.5}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnScroll
            zoomOnScroll={false}
          />
        )}
        {!nodes.length && <p className="px-2 py-3 text-xs text-muted-foreground">Loading the shots…</p>}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </section>
  );
}

function PlayToggle(props: { on: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={props.on} disabled={props.disabled} onClick={props.onClick} title={props.disabled ? "Choose a take in a shot first" : "The chosen takes in chain order, joined as the reel joins them"} className={cn("ml-auto flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50", props.on && "border-ring/60 text-foreground")}>
      {props.on ? <Square className="size-3" /> : <Play className="size-3" />}
      Play chain
    </button>
  );
}

const fileOf = (projectId: string) => (f: string) => `/api/files/${projectId}/${f}`;

// Play chain: A, B, C's chosen takes back to back in one player (chainReel), each join as the reel
// makes it; a seam not rendered yet plays as a cut until the reel is made.
function ChainPlay(props: { projectId: string; version: string }) {
  const [clips, setClips] = useState<JoinedClip[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    chainReel(props.projectId).then(
      (c) => live && (setClips(c), setError(null)),
      (e: Error) => live && setError(e.message),
    );
    return () => void (live = false);
  }, [props.projectId, props.version]);
  const file = useMemo(() => fileOf(props.projectId), [props.projectId]);
  const toRender = clips?.filter((c) => c.join === "seam" && !c.seam).map((c) => c.letter) ?? [];
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!clips) return <p className="text-xs text-muted-foreground">Loading the takes…</p>;
  if (!clips.length) return <p className="text-xs text-muted-foreground">Choose a take in a shot first.</p>;
  return (
    <div className="flex flex-col gap-1 md:max-w-2xl">
      <JoinedPlayer clips={clips} file={file} />
      <span className="font-mono text-[10px] text-muted-foreground">
        {clips.map((c) => (c.join ? `${c.join === "seam" && !c.seam ? "cut" : c.join} ${c.letter}` : c.letter)).join(" · ")}
        {toRender.length > 0 && ` · the seam before ${toRender.join(", ")} renders with the reel: a cut until then`}
      </span>
    </div>
  );
}
