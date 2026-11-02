"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Dices, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FadeImage } from "@/components/fade-image";
import type { Take, TakeGuide } from "@/lib/store";
import { goodTake } from "@/lib/score";

// What guided a take, as saved (actions/shot.ts), or read from an older take's layout and kind.
export const GUIDES: Record<TakeGuide, string> = { sheet: "sheet only", "sheet+key1": "sheet + key 1", layout: "clay clip", keys: "keys" };
export const guideOf = (t: Take): TakeGuide => t.guide ?? (t.layout ? "layout" : t.kind === "character" ? "sheet" : "keys");
const guideLine = (t: Take) => (/^[A-Z]_[A-Z]( |$)/.test(t.keys) ? `chained ${t.keys.split(" ").join(" + ")}` : GUIDES[guideOf(t)]);
const scoreLine = (t: Take) => (t.score ? (goodTake(t.score, t.frames) ? "steady" : `pops in ${t.score.popins}/${t.frames} frames`) : null);
const two = (n: number) => String(n).padStart(2, "0");

// The takes rail beside the player: takes 01..N, one shown at a time (‹ n/N ›, or Up and Down), Enter
// or Choose makes it the shot's chosen take (pickTake: the one the reel plays and the next shot starts
// from). A finished take is not chosen by itself: a shot without a chosen take is not done.
// Recreate shoots the take again from its seed and setup; Try again from its setup on a new seed.
export function TakesRail(props: {
  projectId: string;
  takes: Take[];
  picked?: number;
  running: React.ReactNode;
  busy: boolean;
  canShoot: boolean;
  error: string | null;
  onChoose: (i: number) => void;
  onRecreate: (i: number) => void;
  onTryAgain: (i: number) => void;
}) {
  const { takes, picked } = props;
  const n = takes.length;
  // The take shown: the chosen one at first, the newest when a take lands.
  const [at, setAt] = useState(picked ?? n - 1);
  const [seen, setSeen] = useState(n);
  if (seen !== n) {
    setSeen(n);
    setAt(n > seen ? n - 1 : Math.min(at, n - 1));
  }
  const i = Math.max(0, Math.min(at, n - 1));
  const t = takes[i];
  const flip = (d: number) => n && setAt((i + d + n) % n);
  const choose = (k: number) => !props.busy && takes[k] && !takes[k].draft && k !== picked && props.onChoose(k);

  // Up and Down flip, Enter chooses: from anywhere on the page but a field, a button or a dialog.
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !n) return;
      const el = e.target as HTMLElement | null;
      const inRail = !!el && rail.current?.contains(el);
      if (el && !inRail && el !== document.body) return;
      if (inRail && el !== rail.current && e.key === "Enter") return;
      if (document.querySelector("[aria-modal]")) return;
      if (e.key === "ArrowUp") flip(-1);
      else if (e.key === "ArrowDown") flip(1);
      else if (e.key === "Enter") choose(i);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  return (
    <div ref={rail} tabIndex={-1} aria-label="Takes rail" className="flex min-w-0 flex-col gap-2 rounded-lg border p-2 outline-none">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Takes</span>
        {n > 0 && (
          <>
            <Button size="icon-xs" variant="ghost" aria-label="Previous take" disabled={n < 2} onClick={() => flip(-1)}>
              <ChevronLeft />
            </Button>
            <span className="font-mono text-xs text-foreground" aria-live="polite">
              {two(i + 1)}/{two(n)}
            </span>
            <Button size="icon-xs" variant="ghost" aria-label="Next take" disabled={n < 2} onClick={() => flip(1)}>
              <ChevronRight />
            </Button>
          </>
        )}
      </div>
      {props.running}
      {t ? (
        <>
          <video key={t.video} src={file(t.video)} controls loop playsInline preload="metadata" className="aspect-[768/448] w-full rounded-md bg-black" />
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono text-foreground">Take {two(i + 1)}</span>
            {i === picked && (
              <span className="inline-flex items-center gap-0.5 text-primary">
                <Check className="size-3" />
                chosen
              </span>
            )}
            {t.draft && <span>· draft, half size</span>}
            <span>· {guideLine(t)}</span>
            {scoreLine(t) && <span title={t.score && `Camera travel ${t.score.travel.toFixed(0)} px of flow; frames where something appears out of nowhere: ${t.score.popins} of ${t.frames}, worst spike ${t.score.worst.toFixed(1)}`}>· {scoreLine(t)}</span>}
            <span className="font-mono text-[10px]">· seed {t.seed}</span>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant={i === picked ? "outline" : "default"} aria-pressed={i === picked} disabled={props.busy || t.draft || i === picked} onClick={() => choose(i)} title={t.draft ? "A draft is not chosen: shoot it full first" : "This take is the shot's: the reel plays it and the next shot starts on its last frame (Enter)"}>
              <Check data-icon="inline-start" />
              {i === picked ? "Chosen" : "Choose"}
            </Button>
            <Button size="sm" variant="ghost" disabled={!props.canShoot || !t.setup} onClick={() => props.onRecreate(i)} title={t.setup ? `Shoot it again: seed ${t.seed} and what it was made from (the camera stays as it is now)` : "An older take: it did not keep what it was made from"}>
              <RotateCcw data-icon="inline-start" />
              Recreate
            </Button>
            <Button size="sm" variant="ghost" disabled={!props.canShoot || !t.setup} onClick={() => props.onTryAgain(i)} title={t.setup ? "Shoot it again from what it was made from, on a new seed" : "An older take: it did not keep what it was made from"}>
              <Dices data-icon="inline-start" />
              Try again
            </Button>
          </div>
          {picked === undefined && <p className="text-xs text-muted-foreground">Not done: choose a take for this shot.</p>}
          <ol aria-label="Every take" className="flex flex-col gap-1">
            {takes.map((x, k) => (
              <li key={x.video}>
                <button type="button" aria-current={k === i} onClick={() => setAt(k)} onDoubleClick={() => choose(k)} className="flex w-full min-w-0 items-center gap-2 rounded-md border border-transparent p-1 text-left text-xs text-muted-foreground hover:bg-muted aria-[current=true]:border-border aria-[current=true]:bg-muted">
                  <span className="font-mono text-foreground">{two(k + 1)}</span>
                  {x.strip ? <FadeImage src={file(x.strip)} alt="" className="h-6 w-16 shrink-0 rounded-sm border object-cover object-left" /> : <span className="h-6 w-16 shrink-0 rounded-sm border bg-black" />}
                  <span className="min-w-0 flex-1 truncate">
                    {x.draft ? "draft · " : ""}
                    {guideLine(x)}
                    {scoreLine(x) ? ` · ${scoreLine(x)}` : ""}
                  </span>
                  {k === picked && <Check aria-label="chosen" className="size-3.5 shrink-0 text-primary" />}
                </button>
              </li>
            ))}
          </ol>
          <p className="text-[10px] text-muted-foreground">↑ ↓ flip · Enter chooses</p>
        </>
      ) : (
        !props.running && <p className="text-xs text-muted-foreground">No takes yet. Shoot on the picture.</p>
      )}
      {props.error && <p className="text-xs text-destructive">{props.error}</p>}
    </div>
  );
}
