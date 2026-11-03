"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowDown, ArrowLeftRight, ArrowUp, BookOpen, Check, Circle, CircleCheck, CircleDot, Clapperboard, Link2, LoaderCircle, Pencil, Plus, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { MOVES, SIZES, type SizeId } from "@/lib/camera";
import type { Join } from "@/lib/store";
import { exportReel, saveReel } from "@/features/reel/actions/reel";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { chainLinks, chainNext, deleteShot, exampleShots, newShot, renameShot, reverseOf, reverseShot, selectShot } from "../actions/shots";
import { SHOT_TYPES } from "../state";

// A shot's row in the Film list: its number comes from the order, one thumb (the chosen take's frames, else key 1)
// are project files, line is what happens. state: running (its take is shooting), chosen (a take is
// picked, ready for the reel), takes (shot, none chosen), keys (key 1 painted), empty.
export type ShotState = "running" | "chosen" | "takes" | "keys" | "empty";
export type ShotListRow = { id: string; name: string; active: boolean; picked: boolean; key1: string | null; size: SizeId | null; line: string; state: ShotState; chosen: string | null };

const STATES: Record<ShotState, { label: string; icon: typeof Circle; className?: string }> = {
  running: { label: "Shooting", icon: LoaderCircle, className: "motion-safe:animate-spin text-foreground" },
  chosen: { label: "Take chosen", icon: CircleCheck, className: "text-primary" },
  takes: { label: "Takes, none chosen", icon: CircleDot },
  keys: { label: "Key 1 painted, no take yet", icon: Circle, className: "text-foreground" },
  empty: { label: "Nothing made yet", icon: Circle },
};
export function State({ state }: { state: ShotState }) {
  const { label, icon: Icon, className } = STATES[state];
  return <Icon aria-label={label} className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
}

// Moves the shot `id` to position `to`.
const move = <T extends { id: string }>(list: T[], id: string, to: number) => {
  const from = list.findIndex((x) => x.id === id);
  if (from < 0 || from === to) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

// The scene's shots as the Film's left list, in the reel's order: pick one to work on (it fills the
// centre and its takes the rail), drag a row (or Alt+arrow) to reorder, which is the reel's order too
// (saveReel, the joins kept by position). + Shot adds one from a size (presets and bare camera moves
// under More); the active row renames or removes its shot.
// Next shot from its last frame adds the shot after the active one, starting on its take's last
// frame (B_C on A_B). Reverse, on a close-up of two, adds the same close-up after it on the other
// one speaking. Between two rows, how the film goes from one to the next (Cut, Fade, Dip to black,
// or Diffusion: a short LTX seam from the first's last frame to the second's first); the active
// row moves up or down. Make the film joins every chosen take, in this order, into one MP4.
// On an empty Film, Example: they meet fills in four shot rows, beside the link to the workflow.
// A click on a row also plays it in the centre (onPlay): its chosen take, else key 1.
const WORKFLOW = "https://github.com/mercurio-develop/niflheim-studio/blob/main/docs/WORKFLOW.md";
export function ShotList(props: { projectId: string; shots: ShotListRow[]; joins: Join[]; locked?: boolean; hasTake?: boolean; version?: string; empty?: boolean; onPlay?: (id: string) => void }) {
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const [order, setOrder] = useState(props.shots);
  const [dragging, setDragging] = useState<string | null>(null);
  const shotKey = props.shots.map((s) => `${s.id}${s.active ? "*" : ""}${s.picked ? "+" : ""}${s.state}${s.key1}${s.chosen}${s.line}`).join(",");
  // A new list from the server (a shot added, picked, shot) replaces the local order.
  const [seen, setSeen] = useState(shotKey);
  if (seen !== shotKey) {
    setSeen(shotKey);
    setOrder(props.shots);
  }
  const [adding, setAdding] = useState(false);
  const [bare, setBare] = useState(false); // the bare camera moves, under More
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const busy = pending || props.locked;
  const run = (fn: () => Promise<unknown>) => start(() => fn().then(() => setError(null), (e: Error) => setError(e.message)));
  const [dialog, ask] = useConfirm();
  const [links, setLinks] = useState<Record<string, string>>({});
  const saveOrder = (ids: string[]) => {
    if (ids.join() === props.shots.map((s) => s.id).join()) return;
    run(() => saveReel(props.projectId, { order: ids, joins: props.joins.slice(0, Math.max(0, ids.length - 1)) }));
  };
  // The joins by position, a fade where none was chosen (as the reel exports them).
  const joins = order.slice(1).map((_, i) => props.joins[i] ?? "fade");
  const setJoin = (i: number, j: Join) => run(() => saveReel(props.projectId, { order: order.map((x) => x.id), joins: joins.map((x, k) => (k === i ? j : x)) }));
  const shift = (id: string, by: -1 | 1) => {
    const at = order.findIndex((x) => x.id === id);
    const next = move(order, id, Math.max(0, Math.min(order.length - 1, at + by)));
    setOrder(next);
    saveOrder(next.map((x) => x.id));
  };
  const chosen = order.filter((s) => s.picked).length;
  const [made, setMade] = useState(false);
  const makeFilm = () =>
    run(async () => {
      await saveReel(props.projectId, { order: order.map((x) => x.id), joins });
      await exportReel(props.projectId);
      setMade(true);
    });
  useEffect(() => {
    chainLinks(props.projectId).then(setLinks, () => setLinks({}));
  }, [props.projectId, shotKey, props.locked, pending]);
  const [reverse, setReverse] = useState<string | null>(null);
  useEffect(() => {
    reverseOf(props.projectId).then(setReverse, () => setReverse(null));
  }, [props.projectId, shotKey, props.locked, props.version]);
  const active = props.shots.find((s) => s.active);

  const cards = (list: { id: string; label: string; line: string }[]) => (
    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
      {list.map((t) => (
        <button
          key={t.id}
          type="button"
          disabled={busy}
          onClick={() => {
            setAdding(false);
            run(() => newShot(props.projectId, t.id));
          }}
          className="flex flex-col items-start rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors hover:border-ring/60"
        >
          <span className="text-foreground">{t.label}</span>
          <span className="text-muted-foreground">{t.line}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      {dialog}
      <ol aria-label="Shots" className="flex flex-col gap-1.5">
        {order.map((s, i) => (
          <JoinAnd key={s.id} join={i > 0 ? joins[i - 1] : null} onJoin={(j) => setJoin(i - 1, j)} locked={busy}>
          {renaming === s.id ? (
            <li key={s.id}>
              <form
                className="flex items-center gap-1 rounded-md border p-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  setRenaming(null);
                  run(() => renameShot(props.projectId, s.id, name));
                }}
              >
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label="Shot name" className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" />
                <button type="submit" aria-label="Save the name" className="rounded p-1 text-muted-foreground hover:text-foreground">
                  <Check className="size-3.5" />
                </button>
              </form>
            </li>
          ) : (
            <li
              key={s.id}
              draggable={!busy}
              onDragStart={(e) => {
                setDragging(s.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!dragging || dragging === s.id) return;
                e.preventDefault();
                setOrder((o) => move(o, dragging, i));
              }}
              onDragEnd={() => {
                setDragging(null);
                saveOrder(order.map((x) => x.id));
              }}
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                const next = move(order, s.id, Math.max(0, Math.min(order.length - 1, i + (e.key === "ArrowUp" ? -1 : 1))));
                setOrder(next);
                saveOrder(next.map((x) => x.id));
              }}
              className={cn(
                "group relative flex min-h-16 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-xs transition-colors",
                s.active ? "border-primary/60 bg-muted/70 font-medium" : "text-muted-foreground hover:border-ring/60 hover:text-foreground",
                dragging === s.id && "opacity-50",
                !busy && "cursor-grab"
              )}
            >
              <span className="w-3.5 shrink-0 text-center font-mono text-[11px] text-muted-foreground">{i + 1}</span>
              <button
                type="button"
                aria-current={s.active || undefined}
                disabled={busy}
                onClick={() => (props.onPlay?.(s.id), !s.active && run(() => selectShot(props.projectId, s.id)))}
                title={`${s.name}${links[s.id] ? ` · ${links[s.id]}` : ""} (drag, or Alt+↑↓, to move)`}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                {/* One thumb: the chosen take, else key 1. */}
                {s.chosen || s.key1 ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={file(s.chosen || s.key1!)}
                    alt={s.chosen ? "The chosen take" : ""}
                    className={cn("h-10 w-[4.5rem] shrink-0 rounded border bg-black object-cover", s.chosen && "object-left")}
                  />
                ) : (
                  <span aria-label="No key 1 yet" className="h-10 w-[4.5rem] shrink-0 rounded border border-dashed bg-muted/30" />
                )}
                <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                  <span className="flex items-center gap-1">
                    {s.size && (
                      <span className="shrink-0 rounded-full border border-border/80 px-1.5 py-0 font-mono text-[9px] leading-3 text-muted-foreground">
                        {SIZES.find((x) => x.id === s.size)?.label ?? s.size}
                      </span>
                    )}
                    {links[s.id] && (
                      <span className="shrink-0 font-mono text-[9px] text-primary/80">
                        {links[s.id]}
                      </span>
                    )}
                  </span>
                  <span className={cn("line-clamp-2 text-xs leading-snug", s.active ? "text-foreground font-medium" : "text-muted-foreground")}>
                    {s.line || s.name}
                  </span>
                </span>
                <State state={s.state} />
              </button>
              {s.active && (
                <span className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Rename ${s.name}`}
                    disabled={busy}
                    onClick={() => (setName(s.name), setRenaming(s.id))}
                    className="rounded p-1 opacity-70 hover:opacity-100 hover:text-foreground"
                  >
                    <Pencil className="size-3" />
                  </button>
                  {order.length > 1 && (
                    <>
                      <button type="button" aria-label={`Move ${s.name} up`} disabled={busy || i === 0} onClick={() => shift(s.id, -1)} className="rounded p-1 opacity-70 hover:opacity-100 hover:text-foreground disabled:opacity-30">
                        <ArrowUp className="size-3" />
                      </button>
                      <button type="button" aria-label={`Move ${s.name} down`} disabled={busy || i === order.length - 1} onClick={() => shift(s.id, 1)} className="rounded p-1 opacity-70 hover:opacity-100 hover:text-foreground disabled:opacity-30">
                        <ArrowDown className="size-3" />
                      </button>
                    </>
                  )}
                  {props.shots.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${s.name}`}
                      disabled={busy}
                      onClick={async () => (await ask({ title: `Remove ${s.name}?`, body: "The shot and all its takes leave the list and the film. This can't be undone.", action: "Remove shot" })) && run(() => deleteShot(props.projectId, s.id))}
                      className="rounded p-1 opacity-70 hover:opacity-100 hover:text-destructive"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </span>
              )}
            </li>
          )}
          </JoinAnd>
        ))}
      </ol>
      {/* The film: every chosen take in this order with these joins, one MP4 (Watch Reel plays it). */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card/40 p-2">
        <button type="button" disabled={busy || !chosen} onClick={makeFilm} title={chosen ? `Join the ${chosen} chosen take${chosen === 1 ? "" : "s"} in this order, with the joins above` : "Choose a take in a shot first"} className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
          <Clapperboard className="size-3.5" />
          Make the film
        </button>
        <span className="min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground">
          {made ? (
            <>
              Joining it now. <Link href={`/p/${props.projectId}/export`} className="text-foreground underline underline-offset-2">Watch Reel</Link> plays it when it is done.
            </>
          ) : (
            `${chosen} of ${order.length} shots chosen; a shot with no chosen take is left out.`
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={busy} aria-expanded={adding} onClick={() => setAdding(!adding)} className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground">
          <Plus className="size-3" />
          Shot
        </button>
        {active && (
          <button type="button" disabled={busy || !props.hasTake} onClick={() => run(() => chainNext(props.projectId))} title={props.hasTake ? `A new shot after ${active.name} that starts on the last frame of its take` : "Shoot a take first: the next shot starts on its last frame"} className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50">
            <Link2 className="size-3" />
            Next shot from its last frame
          </button>
        )}
        {active && reverse && (
          <button type="button" disabled={busy} onClick={() => run(() => reverseShot(props.projectId))} title={`The same close-up after ${active.name}, on ${reverse} speaking`} className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50">
            <ArrowLeftRight className="size-3" />
            Reverse on {reverse}
          </button>
        )}
      </div>
      {props.empty && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" disabled={busy} onClick={() => run(() => exampleShots(props.projectId))} title="Four shots on the first two characters: a long shot, a mid shot and two close-ups with their lines" className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50">
            <Sparkles className="size-3" />
            Example: they meet
          </button>
          <a href={WORKFLOW} target="_blank" rel="noreferrer" className="flex items-center gap-1 px-1 text-xs text-muted-foreground hover:text-foreground">
            <BookOpen className="size-3" />
            How it works, in 12 clicks
          </a>
        </div>
      )}
      {adding && (
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">Size</span>
          {cards(SIZES)}
          <button type="button" aria-expanded={bare} onClick={() => setBare(!bare)} className="self-start text-xs text-muted-foreground hover:text-foreground">
            {bare ? "Hide the presets and camera moves" : "More: start from a preset or a camera move"}
          </button>
        </div>
      )}
      {adding && bare && cards(SHOT_TYPES)}
      {adding && bare && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Start from</span>
          {MOVES.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                run(() => newShot(props.projectId, m.id));
              }}
              className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground"
            >
              {m.label}
            </button>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

// How the film goes from the shot before into this one, above its row; the first row has none.
const JOINS: { id: Join; label: string; title: string }[] = [
  { id: "cut", label: "Cut", title: "Straight from one shot to the next" },
  { id: "fade", label: "Fade", title: "A short crossfade" },
  { id: "dip", label: "Dip", title: "Fade to black and back in" },
  { id: "seam", label: "Diffusion", title: "A short generated transition (LTX-2.5, about 40 s to render) from the last frame of the shot before to the first of this one" },
];
function JoinAnd(props: { join: Join | null; onJoin: (j: Join) => void; locked?: boolean; children: React.ReactNode }) {
  return (
    <>
      {props.join && (
        <li role="radiogroup" aria-label="How this shot follows the one before" className="flex items-center gap-1 pl-6">
          <span aria-hidden className="mr-0.5 h-3 w-px bg-border" />
          {JOINS.map((j) => (
            <button
              key={j.id}
              type="button"
              role="radio"
              aria-checked={props.join === j.id}
              disabled={props.locked}
              title={j.title}
              onClick={() => props.join !== j.id && props.onJoin(j.id)}
              className={cn("rounded-full border px-1.5 py-px text-[10px] transition-colors", props.join === j.id ? "border-primary bg-primary/15 text-foreground" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground")}
            >
              {j.label}
            </button>
          ))}
        </li>
      )}
      {props.children}
    </>
  );
}
