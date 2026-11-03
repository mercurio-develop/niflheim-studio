"use client";

import { useEffect, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { MOVES, SIZES, type SizeId } from "@/lib/camera";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { chip } from "@/features/scene/components/chip";
import { addCastMember, castToPlace } from "@/features/scene/actions/assets";
import { keyLine, keyPoses, setKeyPose } from "../actions/keyframes";
import { setShotSize, shotSize } from "../actions/shots";
import { SHOT_TYPES } from "../state";
import { slug } from "../ingredients";
import { PickThumb, type CameraBridge } from "./shot-camera";
import { CameraTiles, SizeCards, useOptionThumbs } from "./option-cards";
import { FROM_SHELF, FROM_WHO, carries } from "./asset-shelf";
import { OptionalDetails, PaceMeter, PopChip, WhatHappens, type Detail, type Mention } from "./composer";

export type Says = { who: string; text: string };
export type CastChip = { id: string; name: string; on: boolean };

// One opener each: what the character does first (the rest of the beats are under Optional details).
const EXAMPLES = ["stands still, breathing slowly", "looks around warily", "lowers their head"];

// The shot composer at the top of the Film step: five controls. What happens, one sentence where @
// names the cast, a prop or the place (each a chip; a click swaps who). Then a row of chips: Who
// (each one in or out, ★ who it is about when the main character is out, the face in the main
// character's or the subject's panel), Size (Long, Mid, Close-up, Over-the-shoulder: the framing and
// a gentle move), Camera (the presets the picture flies) and Says (who speaks, the words alone, and
// whether they fit the shot). A roster character with a finished turnaround not on the stage gets
// '+ place': it stands them on the floor beside the main character. The rest of the shot (beats,
// chain, guide, frames, the sheet by hand) is under Optional details. Empty, What happens starts as
// key 1's paint line (who is on, with their pose), asked again when who, a pose or a prop changes.
export function ShotRow(props: {
  projectId: string;
  move: string;
  seconds: number;
  sayFor: number; // how long the take is, for the line's pace
  locked?: boolean;
  cast: CastChip[];
  subject: string | null;
  onCast: (id: string, on: boolean, star?: boolean) => void;
  start: string;
  onStart: (v: string) => void;
  says: Says;
  onSays: (s: Says) => void;
  camera: CameraBridge | null;
  fileUrl: (f: string) => string;
  face: React.ReactNode;
  details: Detail[];
  guide: string; // what guides the takes, chosen from the size and the line (state.ts suggestedKind)
  detailsOpen: boolean;
  onDetailsOpen: (open: boolean) => void;
  onReset: () => void;
}) {
  const [size, setSize] = useState<SizeId | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const opener = (id: string) => ({ open: open === id, onOpen: (o: boolean) => setOpen(o ? id : null) });
  const thumbs = useOptionThumbs(props.camera?.thumbs ?? null);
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
          setError(r.placed ? null : `${m.name} is on the stage but this set has no floor: stand them in the Scene step.`);
          setRoster((xs) => xs.filter((x) => x.cid !== m.cid));
        },
        (e: Error) => setError(e.message),
      ),
    );
  const pick = (s: SizeId) => {
    setSize(s);
    setOpen(null);
    start(() => setShotSize(props.projectId, s).then(() => setError(null), (e: Error) => setError(e.message)));
  };
  const onKey = props.cast.filter((x) => x.on).map((x) => x.id).join(",");
  const [line, setLine] = useState<string | null>(null);
  const [poses, setPoses] = useState<Awaited<ReturnType<typeof keyPoses>>>({});
  const [asked, setAsked] = useState(0); // a pose picked here: ask the line and the poses again
  // Asked again at once when who is on changes (the toggle's save runs first: server actions run in
  // order), and when a pose or a prop on the stage is saved (the bridge's stage).
  const stage = props.camera?.stage;
  useEffect(() => {
    let live = true;
    keyLine(props.projectId).then((x) => live && setLine(x), () => live && setLine(null));
    keyPoses(props.projectId).then((x) => live && setPoses(x), () => live && setPoses({}));
    return () => void (live = false);
  }, [props.projectId, onKey, props.subject, props.move, stage, asked]);
  // A pose picked on a Who chip is what key 1 paints them in: saved, nothing rendered.
  const pose = (who: string, id: string) =>
    start(() => setKeyPose(props.projectId, who, id).then(() => (setError(null), setAsked((n) => n + 1)), (e: Error) => setError(e.message)));
  const sizeSpec = SIZES.find((x) => x.id === size);
  const mainOn = props.cast.find((x) => x.id === "main")?.on ?? false;
  const names = props.cast.filter((x) => x.on).map((x) => x.name);
  const speakers = props.cast.filter((x) => x.on);
  const speaker = speakers.find((x) => x.id === props.says.who) ?? speakers.find((x) => x.id === props.subject) ?? speakers[0];
  // Whose face the take's expression is: the main character's, else the subject's.
  const faceOf = mainOn ? "main" : props.subject;

  // What @ lists: the cast in the shot (an asset with a picture by its @handle, the main character by
  // name), the props with a picture, and the place.
  const assets = props.camera?.assets ?? [];
  const mentions: Mention[] = [
    ...props.cast.map((x): Mention => {
      const a = assets.find((y) => y.id === x.id);
      const pic = a?.image ? (a.kind === "character" ? (a.cutouts?.front ?? a.image) : (a.views?.front ?? a.image)) : undefined;
      return { key: x.id, name: x.name, insert: a?.image ? `@${slug(a.name)}` : x.name, kind: a && a.kind !== "character" ? "prop" : "cast", image: pic, on: x.on };
    }),
    ...assets.filter((a) => a.image && !props.cast.some((x) => x.id === a.id)).map((a): Mention => ({ key: a.id, name: a.name, insert: `@${slug(a.name)}`, kind: a.kind === "character" ? "cast" : "prop", image: a.views?.front ?? a.image, on: false })),
    { key: "place", name: "the place", insert: "the place", kind: "place" },
  ];

  const preset = SHOT_TYPES.find((x) => x.id === props.camera?.preset);
  const cameraLabel = preset?.label ?? MOVES.find((x) => x.id === props.move)?.label ?? "By hand";

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="The shot">
      <div data-tour="what-happens">
        <WhatHappens
          value={props.start}
          onValue={props.onStart}
          onPick={(m) => m.on === false && props.cast.some((x) => x.id === m.key) && props.onCast(m.key, true)}
          mentions={mentions}
          fileUrl={props.fileUrl}
          locked={props.locked}
          placeholder={line ? `${line} What happens? (@ names someone)` : names.length > 1 ? `What happens: ${names[0]} and ${names[1]} face each other (@ names someone)` : `What happens: ${names[0] ?? "they"} stands still, breathing slowly (@ names someone)`}
        />
      </div>
      {!props.start.trim() && (
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" disabled={props.locked} onClick={() => props.onStart(`${names[0] ?? "They"} ${x}`)} className={chip(false)}>
              {x}
            </button>
          ))}
        </div>
      )}
      <div data-tour="who" className="flex flex-wrap items-center gap-1.5">
        {/* Who takes a thumb dropped from the shelf (in the shot); a chip dragged off it goes out.
            A drop only says in or out (setInShot writes shot.off): nobody moves on the floor.
            Standing someone stays the '+ place' chip or a click on the stage. */}
        <div
          role="group"
          aria-label="Who"
          onDragOver={(e) => {
            if (props.locked || !(carries(e, FROM_SHELF) || carries(e, FROM_WHO))) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = carries(e, FROM_SHELF) ? "copy" : "move";
            setOver(carries(e, FROM_SHELF));
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            setOver(false);
            e.preventDefault();
            e.stopPropagation();
            const id = e.dataTransfer.getData(FROM_SHELF);
            if (props.locked || !props.cast.some((c) => c.id === id && !c.on)) return;
            props.onCast(id, true);
          }}
          className={cn("flex flex-wrap items-center gap-1.5 rounded-md ring-primary", over && "ring-2")}
        >
        <span className="mr-0.5 text-xs text-muted-foreground">Who</span>
        {props.cast.map((x) => (
          // An on chip drags: let go where nothing takes it (dropEffect none) or on the shelf and it goes out.
          <div
            key={x.id}
            draggable={!props.locked && x.on}
            onDragStart={(e) => {
              e.dataTransfer.setData(FROM_WHO, x.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={(e) => e.dataTransfer.dropEffect === "none" && !props.locked && props.onCast(x.id, false)}
          >
          <PopChip {...opener(`who:${x.id}`)} on={x.on} label={`${x.name}${props.subject === x.id ? " ★" : ""}`} title={x.on ? `${x.name}: drag off Who to take out` : x.name} disabled={props.locked}>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={x.on} onChange={() => props.onCast(x.id, !x.on)} className="accent-primary" />
              In this shot
            </label>
            {x.on && x.id !== "main" && !mainOn && (
              <label className="flex items-center gap-2" title="The subject: who the shot is about">
                <input type="radio" checked={props.subject === x.id} onChange={() => props.onCast(x.id, true, true)} className="accent-primary" />
                The shot is about {x.name}
              </label>
            )}
            {x.on && !!poses[x.id]?.poses.length && (
              <div role="group" aria-label={`${x.name}'s pose in key 1`} className="flex flex-col gap-1">
                <span className="text-muted-foreground">Pose in key 1</span>
                <div className="flex flex-wrap gap-1">
                  <PickThumb label="As designed" on={!poses[x.id].current} onPick={() => pose(x.id, "")} />
                  {poses[x.id].poses.map((p) => (
                    <PickThumb key={p.id} label={p.label} src={p.src && props.fileUrl(p.src)} on={poses[x.id].current === p.id} onPick={() => pose(x.id, p.id)} />
                  ))}
                </div>
              </div>
            )}
            {x.on && faceOf === x.id ? props.face : x.on && <span className="text-muted-foreground">The face is set on {mainOn ? "the main character" : "who the shot is about"}.</span>}
          </PopChip>
          </div>
        ))}
        </div>
        {roster.map((m) => (
          <button key={m.cid} type="button" disabled={props.locked || pending} onClick={() => place(m)} title={`Stand ${m.name} on the floor in front of the camera, beside the main character`} className={cn(chip(false), "inline-flex items-center gap-1 border-dashed")}>
            <Plus className="size-3" />
            {m.name}
            <span className="text-muted-foreground">place</span>
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        <PopChip {...opener("size")} on={!!sizeSpec} label={`Size · ${sizeSpec?.label ?? "by hand"}`} title="Size" disabled={props.locked || pending}>
          <SizeCards thumbs={thumbs} value={size} onPick={pick} />
          <span className="text-muted-foreground">Guided by {props.guide}: Guide under Optional details changes it.</span>
        </PopChip>
        <PopChip {...opener("camera")} on={!!preset} label={`Camera · ${cameraLabel}`} title="Camera" disabled={props.locked || !props.camera?.ready}>
          <CameraTiles thumbs={thumbs} value={preset?.id} onPick={(id) => (props.camera?.apply(id), setOpen(null))} />
          <span className="text-muted-foreground">The move by hand, its length and moments are on the picture (Camera).</span>
        </PopChip>
        <PopChip {...opener("says")} on={!!props.says.text.trim()} label={props.says.text.trim() && speaker ? `${speaker.name}: “${props.says.text.trim()}”` : "Says · nothing"} title="Says" disabled={props.locked || !speakers.length}>
          <select aria-label="Who says the line" value={speaker?.id ?? ""} onChange={(e) => props.onSays({ who: e.target.value, text: props.says.text })} className="h-8 rounded-md border bg-background px-2 text-xs">
            {speakers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} says
              </option>
            ))}
          </select>
          <Input aria-label="Says" autoFocus value={props.says.text} onChange={(e) => props.onSays({ who: speaker?.id ?? "", text: e.target.value })} placeholder="the words alone, no quotes (empty: no line)" maxLength={300} className="h-8 text-xs" />
          <PaceMeter text={props.says.text} seconds={props.sayFor} />
        </PopChip>
      </div>
      {!names.length && <p className="text-xs text-destructive">Everyone is out of this shot: open a Who chip and tick In this shot, or drag one in from the shelf.</p>}
      <OptionalDetails details={props.details} open={props.detailsOpen} onOpen={props.onDetailsOpen} onReset={props.onReset} locked={props.locked} />
      {error && <p className="text-xs text-destructive">{error}</p>}
      {thumbs.capture}
    </div>
  );
}
