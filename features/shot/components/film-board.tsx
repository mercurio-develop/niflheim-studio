"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Circle, CircleDashed, LayoutGrid, MousePointerClick, Play, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingDots } from "@/components/loading-dots";
import { FadeImage } from "@/components/fade-image";
import { cn } from "@/lib/utils";
import { runColumn, useMakeAll, type Column } from "@/features/reel/components/make-all";
import { pickTake } from "../actions/shot";
import { selectShot } from "../actions/shots";
import { boardShots, type BoardShot } from "./film-board-data";

// Board on or off, kept across shots: selecting a shot remounts the shot list (and Make all
// selects every shot in turn), so the toggle lives here and in the browser's storage.
const KEY = "nifl-film-board";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const boardOn = () => localStorage.getItem(KEY) === "1";
const setBoard = (on: boolean) => (localStorage.setItem(KEY, on ? "1" : "0"), listeners.forEach((l) => l()));
export const useBoard = () => useSyncExternalStore(subscribe, boardOn, () => false);

export function BoardToggle(props: { disabled?: boolean }) {
  const on = useBoard();
  return (
    <button type="button" aria-pressed={on} disabled={props.disabled} onClick={() => setBoard(!on)} title="The shots as a grid: key 1, takes and the chosen take, each column run for every shot" className={cn("flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors hover:border-ring/60 hover:text-foreground", on ? "border-ring/60 text-foreground" : "text-muted-foreground")}>
      <LayoutGrid className="size-3" />
      Board
    </button>
  );
}

type Glyph = "todo" | "stale" | "running" | "done" | "choose" | "error";
const GLYPH: Record<Glyph, { label: string; icon: React.ReactNode }> = {
  todo: { label: "not made", icon: <Circle className="size-3 text-muted-foreground" /> },
  stale: { label: "out of date", icon: <CircleDashed className="size-3 text-muted-foreground" /> },
  running: { label: "running", icon: <LoadingDots className="text-foreground" /> },
  done: { label: "done", icon: <Check className="size-3 text-foreground" /> },
  choose: { label: "waiting for you to choose", icon: <MousePointerClick className="size-3 text-primary" /> },
  error: { label: "failed", icon: <TriangleAlert className="size-3 text-destructive" /> },
};
const COLUMNS: { id: Column; label: string; title: string }[] = [
  { id: "keys", label: "Key 1", title: "Paint the frames of every shot that says what happens" },
  { id: "take", label: "Take", title: "Shoot 2 takes of every shot that says what happens" },
  { id: "pick", label: "Chosen", title: "Keep the steadiest take of every shot with takes and none chosen yet" },
];

// Which shots a column head runs: what the step needs (something said happens, a take to keep),
// and never over a take you chose.
const runs = (c: Column, s: BoardShot) => (c === "pick" ? s.picked === null && s.takes.some((t) => !t.draft) : s.beats.start.trim().length >= 3);

const cache = new Map<string, BoardShot[]>();

// The Film board: one row per shot, its Key 1, Take and Chosen as cells (a glyph, a count, up to
// 3 thumbs, one on a phone). A column head runs that step for every shot through Make all's runner; Make all runs
// the columns shot by shot (keys, takes, the pick), so a chained shot starts on the take before it.
// A cell waiting for a choice opens the newest take full screen to choose.
export function FilmBoard(props: { projectId: string; version: string; locked?: boolean }) {
  const router = useRouter();
  const run = useMakeAll(props.projectId);
  const running = !!run?.running;
  const [rows, setRows] = useState<BoardShot[]>(() => cache.get(props.projectId) ?? []);
  const [viewing, setViewing] = useState<{ shot: string; take: number } | null>(null);
  const steps = run?.steps.map((s) => `${s.shot}${s.kind}${s.status}`).join(",") ?? "";
  useEffect(() => {
    let live = true;
    const load = () =>
      boardShots(props.projectId).then(
        (r) => (cache.set(props.projectId, r), live && setRows(r)),
        () => {},
      );
    void load();
    // Takes land while a shot job runs (take 1 of 2): look again now and then.
    const t = running ? setInterval(load, 5000) : undefined;
    return () => ((live = false), clearInterval(t));
  }, [props.projectId, props.version, steps, running]);

  const busy = running || props.locked;
  const stepOf = (shot: string, c: Column) => {
    const mine = run?.steps.filter((s) => s.shot === shot && s.kind === c) ?? [];
    return mine.some((s) => s.status === "running") ? "running" : mine.some((s) => s.status === "error") ? "error" : null;
  };
  const glyph = (s: BoardShot, c: Column): Glyph => {
    const live = stepOf(s.id, c);
    if (live) return live;
    if (c === "keys") return s.keys.length ? (s.keysFresh ? "done" : "stale") : "todo";
    if (c === "take") return s.takes.length ? "done" : "todo";
    return s.picked !== null ? "done" : s.takes.some((t) => !t.draft) ? "choose" : "todo";
  };
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const shown = viewing && rows.find((s) => s.id === viewing.shot);

  return (
    <div aria-label="Film board" className="overflow-x-auto rounded-lg border">
      <div role="table" className="grid min-w-[22rem] grid-cols-[minmax(4.5rem,6rem)_repeat(3,minmax(0,1fr))] sm:grid-cols-[minmax(4.5rem,8rem)_repeat(3,minmax(0,1fr))] text-xs">
        <div role="row" className="contents">
          <span role="columnheader" className="border-b px-2 py-1.5 font-mono text-muted-foreground">Shot</span>
          {COLUMNS.map((c) => {
            const todo = rows.filter((s) => runs(c.id, s));
            return (
              <span key={c.id} role="columnheader" className="flex items-center justify-between gap-1 border-b border-l px-2 py-1">
                <span className="whitespace-nowrap font-mono text-muted-foreground">{c.label}</span>
                <Button size="icon-xs" variant="ghost" disabled={busy || !todo.length} title={todo.length ? `${c.title} (${todo.length})` : c.title} aria-label={`Run ${c.label} for every shot`} onClick={() => runColumn(props.projectId, c.id, todo)}>
                  {run?.column === c.id && running ? <LoadingDots /> : <Play />}
                </Button>
              </span>
            );
          })}
        </div>
        {rows.map((s) => (
          <div key={s.id} role="row" className="contents">
            <button type="button" role="rowheader" disabled={busy} onClick={() => void selectShot(props.projectId, s.id).then(router.refresh, () => {})} className="truncate border-b px-2 py-1.5 text-left text-foreground hover:bg-muted disabled:cursor-default">
              {s.name}
            </button>
            {COLUMNS.map((c) => {
              const g = glyph(s, c.id);
              const takes = s.takes.map((t, i) => ({ ...t, i }));
              const thumbs = c.id === "keys" ? s.keys.slice(0, 3).map((k) => ({ img: k, video: null, i: -1 })) : c.id === "take" ? takes.slice(-3).reverse().map((t) => ({ img: t.strip ?? null, video: t.video, i: t.i })) : s.picked !== null && s.takes[s.picked] ? [{ img: s.takes[s.picked].strip ?? null, video: s.takes[s.picked].video, i: s.picked }] : [];
              const count = c.id === "keys" ? s.keys.length : c.id === "take" ? s.takes.length : s.picked !== null ? `#${s.picked + 1}` : 0;
              const newest = takes.filter((t) => !t.draft).at(-1)?.i;
              const open = (take: number) => setViewing({ shot: s.id, take });
              return (
                <div key={c.id} role="cell" aria-label={`${s.name} ${c.label}: ${GLYPH[g].label}`} className={cn("flex min-w-0 items-center gap-1.5 overflow-hidden border-b border-l px-2 py-1.5", g === "choose" && "cursor-pointer hover:bg-muted")} onClick={g === "choose" && newest !== undefined ? () => open(newest) : undefined}>
                  <span title={GLYPH[g].label} className="flex shrink-0 items-center">{GLYPH[g].icon}</span>
                  <span className="shrink-0 font-mono text-muted-foreground">{count}</span>
                  <span className="flex min-w-0 gap-1 max-sm:[&>*:nth-child(n+2)]:hidden">
                    {thumbs.map((t, k) => (
                      <Thumb key={k} src={t.img && file(t.img)} video={t.video && file(t.video)} onClick={t.i >= 0 && s.takes.length ? () => open(t.i) : undefined} />
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {!rows.length && <p className="px-2 py-3 text-xs text-muted-foreground">Loading the shots…</p>}
      {shown && viewing && (
        <TakeChooser
          projectId={props.projectId}
          shot={shown}
          take={viewing.take}
          file={file}
          locked={busy}
          onTake={(take) => setViewing({ shot: shown.id, take })}
          onClose={() => setViewing(null)}
          onChosen={() => void boardShots(props.projectId).then((r) => (cache.set(props.projectId, r), setRows(r)), () => {})}
        />
      )}
    </div>
  );
}

// A take's strip shows its first frame (frames 0 .. 120 side by side, cropped to the left); an
// older take without one shows the video's first frame.
function Thumb(props: { src: string | null; video: string | null; onClick?: () => void }) {
  const cls = "h-5 w-8 shrink-0 rounded-sm border object-cover object-left sm:h-8 sm:w-14";
  const media = props.src ? <FadeImage src={props.src} alt="" className={cls} /> : props.video ? <video src={props.video} muted playsInline preload="metadata" className={cls} /> : null;
  if (!props.onClick) return media;
  return (
    <button type="button" aria-label="Open the take" onClick={(e) => (e.stopPropagation(), props.onClick!())} className="shrink-0 rounded-sm hover:ring-1 hover:ring-ring">
      {media}
    </button>
  );
}

// The take as big as the screen: arrows flip through the shot's takes, Enter or Choose keeps it
// (the shot is selected first: a take is chosen on the active shot), Esc closes.
function TakeChooser(props: { projectId: string; shot: BoardShot; take: number; file: (f: string) => string; locked?: boolean; onTake: (n: number) => void; onClose: () => void; onChosen: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { shot, take, onTake, onClose } = props;
  const t = shot.takes[take];
  const n = shot.takes.length;
  const chosen = shot.picked === take;
  const can = !!t && !t.draft && !chosen && !props.locked && !pending;
  const choose = () =>
    can &&
    start(() =>
      selectShot(props.projectId, shot.id)
        .then(() => pickTake(props.projectId, take))
        .then(
          () => (props.onChosen(), router.refresh(), onClose()),
          (e: Error) => setError(e.message),
        ),
    );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") onTake((take - 1 + n) % n);
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") onTake((take + 1) % n);
      else if (e.key === "Enter") choose();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  if (!t) return null;
  return createPortal(
    <div role="dialog" aria-modal aria-label={`${shot.name}, take ${take + 1}`} className="fixed inset-0 z-50 flex flex-col gap-3 bg-background p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-foreground">
          {shot.name} <span className="font-mono text-muted-foreground">· take {take + 1} / {n}{t.draft && " · draft"}{chosen && " · chosen"}</span>
        </span>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      <video key={t.video} src={props.file(t.video)} controls autoPlay loop playsInline className="min-h-0 w-full flex-1 rounded-md object-contain" />
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" variant="outline" disabled={n < 2} onClick={() => onTake((take - 1 + n) % n)} aria-label="Previous take">
          <ChevronLeft />
        </Button>
        <Button size="sm" disabled={!can} onClick={choose} title={t.draft ? "A draft is not chosen: shoot it full first" : props.locked ? "Wait for the run to finish" : undefined}>
          {pending ? <LoadingDots /> : <Check data-icon="inline-start" />}
          {chosen ? "Chosen" : "Choose"}
        </Button>
        <Button size="sm" variant="outline" disabled={n < 2} onClick={() => onTake((take + 1) % n)} aria-label="Next take">
          <ChevronRight />
        </Button>
      </div>
      {error && <p className="text-center text-xs text-destructive">{error}</p>}
    </div>,
    document.body,
  );
}
