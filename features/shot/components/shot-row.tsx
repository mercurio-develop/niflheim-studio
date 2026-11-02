"use client";

import { useEffect, useState, useTransition } from "react";
import { SIZES, type SizeId } from "@/lib/camera";
import { Input } from "@/components/ui/input";
import { setShotSize, shotSize } from "../actions/shots";

// The shot in one row at the top of the Film step: its size (Long, Mid, Close-up,
// Over-the-shoulder; a pick sets the framing and a gentle move on the stage) and what happens
// first (the first beat; the later ones are on the picture).
export function ShotRow(props: { projectId: string; move: string; seconds: number; locked?: boolean; happens: string; onHappens: (v: string) => void }) {
  const [size, setSize] = useState<SizeId | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    shotSize(props.projectId).then((s) => setSize(s ?? ""), () => setSize(""));
  }, [props.projectId, props.move, props.seconds]);
  const pick = (s: SizeId) => {
    setSize(s);
    start(() => setShotSize(props.projectId, s).then(() => setError(null), (e: Error) => setError(e.message)));
  };
  const line = SIZES.find((x) => x.id === size)?.line;

  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-label="The shot" className="grid items-center gap-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
        <select aria-label="Size" value={size} disabled={props.locked || pending} onChange={(e) => e.target.value && pick(e.target.value as SizeId)} title={line ?? "Set by hand: pick a size to start again from it"} className="h-9 rounded-md border bg-background px-2 text-sm">
          {!size && <option value="">By hand</option>}
          {SIZES.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <Input aria-label="What happens" value={props.happens} disabled={props.locked} onChange={(e) => props.onHappens(e.target.value)} placeholder="What happens first: stands still, breathing slowly" maxLength={300} />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
