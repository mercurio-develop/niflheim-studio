"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowLeftRight, BookOpen, Check, Link2, Pencil, Plus, Sparkles, X } from "lucide-react";
import { MOVES, SIZES } from "@/lib/camera";
import { cn } from "@/lib/utils";
import { chainLinks, chainNext, deleteShot, exampleShots, newShot, renameShot, reverseOf, reverseShot, selectShot } from "../actions/shots";
import { SHOT_TYPES } from "../state";
import { BoardToggle, FilmBoard, useBoard } from "./film-board";

export type ShotTab = { id: string; name: string; active: boolean; picked: boolean };

// The scene's shots as tabs: pick one to work on (its move, keyframes and takes), add one from a
// size (presets and bare camera moves under More), rename or remove one. A dot marks a shot with a picked take, ready for the reel.
// + Chain next adds the shot after the active one, starting on its take's last frame (B_C on A_B).
// Reverse, on a close-up of two, adds the same close-up after it on the other one speaking.
// Board turns the list into the Film board (film-board.tsx): shots x key, take, chosen.
// On an empty Film, Example: they meet fills in four shot rows, beside the link to the workflow.
const WORKFLOW = "https://github.com/mercurio-develop/niflheim-studio/blob/main/docs/WORKFLOW.md";
export function ShotTabs(props: { projectId: string; shots: ShotTab[]; locked?: boolean; hasTake?: boolean; version?: string; empty?: boolean }) {
  const [adding, setAdding] = useState(false);
  const [bare, setBare] = useState(false); // the bare camera moves, under More
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const board = useBoard();
  const busy = pending || props.locked;
  const run = (fn: () => Promise<unknown>) => start(() => fn().then(() => setError(null), (e: Error) => setError(e.message)));
  const [links, setLinks] = useState<Record<string, string>>({});
  const shotKey = props.shots.map((s) => `${s.id}${s.active ? "*" : ""}${s.picked ? "+" : ""}`).join(",");
  useEffect(() => {
    chainLinks(props.projectId).then(setLinks, () => setLinks({}));
  }, [props.projectId, shotKey, props.locked]);
  const [reverse, setReverse] = useState<string | null>(null);
  useEffect(() => {
    reverseOf(props.projectId).then(setReverse, () => setReverse(null));
  }, [props.projectId, shotKey, props.locked, props.version]);
  const active = props.shots.find((s) => s.active);
  const nextPair = (() => {
    const p = active && links[active.id];
    const n = p ? p.charCodeAt(0) - 64 : 1;
    return `${String.fromCharCode(65 + n)} → ${String.fromCharCode(66 + n)}`;
  })();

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
      <div role="tablist" aria-label="Shots" className="flex flex-wrap items-center gap-1.5">
        {props.shots.map((s) =>
          renaming === s.id ? (
            <form
              key={s.id}
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                setRenaming(null);
                run(() => renameShot(props.projectId, s.id, name));
              }}
            >
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label="Shot name" className="h-7 w-40 rounded-md border bg-background px-2 text-xs" />
              <button type="submit" aria-label="Save the name" className="rounded p-1 text-muted-foreground hover:text-foreground">
                <Check className="size-3.5" />
              </button>
            </form>
          ) : (
            <div key={s.id} className={cn("group flex items-center rounded-full border text-xs transition-colors", s.active ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:border-ring/60 hover:text-foreground")}>
              <button type="button" role="tab" aria-selected={s.active} disabled={busy} onClick={() => run(() => selectShot(props.projectId, s.id))} className="flex items-center gap-1.5 py-0.5 pr-1 pl-2.5">
                {s.picked && <span aria-label="has a picked take" className={cn("size-1.5 rounded-full", s.active ? "bg-primary-foreground" : "bg-primary")} />}
                {s.name}
                {links[s.id] && !s.name.endsWith(links[s.id]) && <span className="font-mono opacity-70">{links[s.id]}</span>}
              </button>
              {s.active && (
                <>
                  <button type="button" aria-label={`Rename ${s.name}`} disabled={busy} onClick={() => (setName(s.name), setRenaming(s.id))} className="rounded p-0.5 opacity-70 hover:opacity-100">
                    <Pencil className="size-3" />
                  </button>
                  {props.shots.length > 1 && (
                    <button type="button" aria-label={`Remove ${s.name}`} disabled={busy} onClick={() => confirm(`Remove ${s.name}? Its takes leave the list.`) && run(() => deleteShot(props.projectId, s.id))} className="mr-1 rounded p-0.5 opacity-70 hover:opacity-100">
                      <X className="size-3" />
                    </button>
                  )}
                </>
              )}
            </div>
          ),
        )}
        <button type="button" disabled={busy} aria-expanded={adding} onClick={() => setAdding(!adding)} className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground">
          <Plus className="size-3" />
          New shot
        </button>
        <BoardToggle />
        {active && (
          <button type="button" disabled={busy || !props.hasTake} onClick={() => run(() => chainNext(props.projectId))} title={props.hasTake ? `A new shot after ${active.name} that starts on the last frame of its take` : "Shoot a take first: the next shot starts on its last frame"} className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50">
            <Link2 className="size-3" />
            Chain next {nextPair}
          </button>
        )}
        {active && reverse && (
          <button type="button" disabled={busy} onClick={() => run(() => reverseShot(props.projectId))} title={`The same close-up after ${active.name}, on ${reverse} speaking`} className="flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-ring/60 hover:text-foreground disabled:opacity-50">
            <ArrowLeftRight className="size-3" />
            Reverse on {reverse}
          </button>
        )}
      </div>
      {board && <FilmBoard projectId={props.projectId} version={`${shotKey}|${props.version ?? ""}|${props.hasTake ? 1 : 0}`} locked={props.locked} />}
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
