"use client";

import { useEffect, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { SIZES, type SizeId } from "@/lib/camera";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { chip } from "@/features/scene/components/chip";
import { addCastMember, castToPlace } from "@/features/scene/actions/assets";
import { setShotSize, shotSize } from "../actions/shots";

type Beats = { start: string; then: string; end: string };
export type Says = { who: string; text: string };
export type CastChip = { id: string; name: string; on: boolean };

// The shot in one row at the top of the Film step: who is in it by name (always shown; a tap leaves
// them out, ★ marks who it is about when the main character is out), its size (Long, Mid, Close-up,
// Over-the-shoulder; a pick sets the framing and a gentle move on the stage) and what happens in
// one line, then what one of them says (Says: who speaks, the words alone). A roster character with a
// finished turnaround who is not on the stage gets '+ place': it stands them on the floor beside the
// main character, in front of the camera. Advanced is the shot's one fold: here it splits the line in three beats (first, as the camera moves, by the end); the shot page opens the rest of it with it.
export function ShotRow(props: { projectId: string; move: string; seconds: number; locked?: boolean; cast: CastChip[]; subject: string | null; onCast: (id: string, on: boolean, star?: boolean) => void; beats: Beats; onBeat: (id: keyof Beats, v: string) => void; advanced: boolean; onAdvanced: (open: boolean) => void; says: Says; onSays: (s: Says) => void }) {
  const [size, setSize] = useState<SizeId | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    shotSize(props.projectId).then((s) => setSize(s ?? ""), () => setSize(""));
  }, [props.projectId, props.move, props.seconds]);
  const [roster, setRoster] = useState<{ cid: string; name: string }[]>([]);
  const castKey = props.cast.map((x) => x.id).join(",");
  useEffect(() => {
    castToPlace(props.projectId).then(setRoster, () => setRoster([]));
  }, [props.projectId, castKey]);
  const place = (m: { cid: string; name: string }) =>
    start(() =>
      addCastMember(props.projectId, m.cid).then(
        (r) => {
          setError(r.placed ? null : `${m.name} is on the stage but this set has no floor: stand them in the Place step.`);
          setRoster((xs) => xs.filter((x) => x.cid !== m.cid));
        },
        (e: Error) => setError(e.message),
      ),
    );
  const pick = (s: SizeId) => {
    setSize(s);
    start(() => setShotSize(props.projectId, s).then(() => setError(null), (e: Error) => setError(e.message)));
  };
  const line = SIZES.find((x) => x.id === size)?.line;
  const mainOn = props.cast.find((x) => x.id === "main")?.on ?? false;
  const names = props.cast.filter((x) => x.on).map((x) => x.name);
  const speakers = props.cast.filter((x) => x.on);
  const speaker = speakers.find((x) => x.id === props.says.who) ?? speakers.find((x) => x.id === props.subject) ?? speakers[0];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Who is in this shot">
        <span className="mr-1 text-xs text-muted-foreground">In this shot</span>
        {props.cast.map((x) => (
          <span key={x.id} className="inline-flex items-center gap-0.5">
            <button type="button" aria-pressed={x.on} disabled={props.locked} onClick={() => props.onCast(x.id, !x.on)} title={x.on ? `Leave ${x.name} out of this shot` : `Put ${x.name} in this shot`} className={chip(x.on)}>
              {x.name}
            </button>
            {x.on && x.id !== "main" && !mainOn && (
              <button type="button" aria-pressed={props.subject === x.id} aria-label={`Make ${x.name} the subject`} title="The subject: who the shot is about" disabled={props.locked} onClick={() => props.onCast(x.id, true, true)} className={cn("rounded-full px-1 text-sm", props.subject === x.id ? "text-primary" : "text-muted-foreground hover:text-foreground")}>
                {props.subject === x.id ? "★" : "☆"}
              </button>
            )}
          </span>
        ))}
        {roster.map((m) => (
          <button key={m.cid} type="button" disabled={props.locked || pending} onClick={() => place(m)} title={`Stand ${m.name} on the floor in front of the camera, beside the main character`} className={cn(chip(false), "inline-flex items-center gap-1 border-dashed")}>
            <Plus className="size-3" />
            {m.name}
            <span className="text-muted-foreground">place</span>
          </button>
        ))}
        {!names.length && <span className="text-xs text-destructive">Put someone or something in the shot.</span>}
      </div>
      <div role="group" aria-label="The shot" className="grid items-center gap-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
        <select aria-label="Size" value={size} disabled={props.locked || pending} onChange={(e) => e.target.value && pick(e.target.value as SizeId)} title={line ?? "Set by hand: pick a size to start again from it"} className="h-9 rounded-md border bg-background px-2 text-sm">
          {!size && <option value="">By hand</option>}
          {SIZES.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <Input aria-label="What happens" value={props.beats.start} disabled={props.locked} onChange={(e) => props.onBeat("start", e.target.value)} placeholder={names.length > 1 ? `What happens: ${names[0]} and ${names[1]} face each other` : `What happens: ${names[0] ?? "they"} stands still, breathing slowly`} maxLength={300} />
        <select aria-label="Who says the line" value={speaker?.id ?? ""} disabled={props.locked || !speakers.length} onChange={(e) => props.onSays({ who: e.target.value, text: props.says.text })} title="Who says the line" className="h-9 rounded-md border bg-background px-2 text-sm">
          {!speaker && <option value="">No one in the shot</option>}
          {speakers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name} says
            </option>
          ))}
        </select>
        <Input aria-label="Says" value={props.says.text} disabled={props.locked || !speaker} onChange={(e) => props.onSays({ who: speaker?.id ?? "", text: e.target.value })} placeholder={`Says: the words alone, no quotes (empty: ${speaker?.name ?? "no one"} says nothing)`} maxLength={300} />
      </div>
      <details open={props.advanced} onToggle={(e) => props.onAdvanced(e.currentTarget.open)} className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Advanced</summary>
        <p className="mt-1 text-xs text-muted-foreground">Open for the whole shot: three beats here, and on the picture and in Takes the camera&apos;s More, Fly, moments, Shoot the pair, the sheet by hand, the prompt, Same seed and Lock camera.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center">
          <span className="text-xs text-muted-foreground">As the camera moves</span>
          <Input aria-label="As the camera moves" value={props.beats.then} disabled={props.locked} onChange={(e) => props.onBeat("then", e.target.value)} placeholder="turns their head toward the camera" maxLength={300} />
          <span className="text-xs text-muted-foreground">By the end</span>
          <Input aria-label="By the end" value={props.beats.end} disabled={props.locked} onChange={(e) => props.onBeat("end", e.target.value)} placeholder="narrows their eyes, shoulders tense" maxLength={300} />
        </div>
      </details>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
