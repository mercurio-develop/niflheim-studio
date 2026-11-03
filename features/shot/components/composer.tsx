"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdvancedToggle } from "@/components/section";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { chip } from "@/features/scene/components/chip";
import { slug } from "../ingredients";

// The pieces of the shot composer (shot-row.tsx lays them out): the What happens box, where @
// lists who and what can be named; a chip that opens a small panel; the pace of a spoken line; and
// Optional details, the shot's fold, one part open at a time.

// What the box can name. insert is what goes in the text: @handle for a scene asset with a picture
// (resolveHandles sends its picture with the take and says its name), the plain name otherwise.
// on is whether it is checked in Who (undefined: not a Who item, as the place).
export type Mention = { key: string; name: string; insert: string; kind: "cast" | "prop" | "place"; image?: string; on?: boolean };
const KIND_LABEL: Record<Mention["kind"], string> = { cast: "cast", prop: "prop", place: "place" };

const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The text in pieces: plain runs and the mentions found in it (an @handle, or a name said as it is).
function tokens(text: string, mentions: Mention[]) {
  const forms = mentions.flatMap((m) => [...new Set([m.insert, m.name])].map((f) => ({ f, m }))).sort((a, b) => b.f.length - a.f.length);
  if (!forms.length || !text) return [{ text, at: 0 }] as { text: string; at: number; m?: Mention }[];
  const re = new RegExp(forms.map((x) => (x.f.startsWith("@") ? `${escape(x.f)}\\b` : `\\b${escape(x.f)}\\b`)).join("|"), "gi");
  const out: { text: string; at: number; m?: Mention }[] = [];
  let last = 0;
  for (const hit of text.matchAll(re)) {
    const at = hit.index!;
    if (at > last) out.push({ text: text.slice(last, at), at: last });
    out.push({ text: hit[0], at, m: forms.find((x) => x.f.toLowerCase() === hit[0].toLowerCase())!.m });
    last = at + hit[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), at: last });
  return out;
}

// Closes when a click lands outside it.
function useOutside(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => (document.removeEventListener("mousedown", down), document.removeEventListener("keydown", key));
  }, [open, onClose]);
  return ref;
}

function MentionList(props: { options: Mention[]; at?: number; fileUrl: (f: string) => string; onPick: (m: Mention) => void; label: string; className?: string }) {
  return (
    <div role="listbox" aria-label={props.label} className={cn("absolute z-30 flex min-w-44 flex-col gap-0.5 rounded-md border bg-background p-1 shadow-md", props.className)}>
      {props.options.map((m, i) => (
        <button key={m.key} type="button" role="option" aria-selected={i === props.at} onMouseDown={(e) => (e.preventDefault(), props.onPick(m))} className={cn("flex items-center gap-2 rounded-sm px-1.5 py-1 text-left text-xs", i === props.at ? "bg-accent text-accent-foreground" : "hover:bg-accent/60")}>
          {m.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={props.fileUrl(m.image)} alt="" className="size-6 rounded-sm border object-contain" />
          ) : (
            <span className="size-6 rounded-sm border bg-muted" />
          )}
          <span className="truncate">{m.name}</span>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground">{KIND_LABEL[m.kind]}</span>
        </button>
      ))}
    </div>
  );
}

// The What happens box: one sentence with a verb. Read, the names in it are chips (a click on one
// swaps it for another of the same kind: who for who, prop for prop); a click elsewhere edits it,
// where @ lists the cast, the props and the place. Typing a name never checks it in Who: its chip
// stays as Who has it, and only a pick (@ or a swap) says onPick, which puts it in.
export function WhatHappens(props: { value: string; onValue: (v: string) => void; onPick?: (m: Mention) => void; mentions: Mention[]; fileUrl: (f: string) => string; locked?: boolean; placeholder: string }) {
  const [editing, setEditing] = useState(false);
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  const [swap, setSwap] = useState<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const swapRef = useOutside(swap !== null, () => setSwap(null));
  const typed = editing ? /@([\w-]*)$/.exec(props.value.slice(0, caret)) : null;
  const options = typed ? props.mentions.filter((m) => slug(m.name).startsWith(slug(typed[1]))).slice(0, 8) : [];
  const listing = options.length > 0;
  const pick = (m: Mention) => {
    if (!typed) return;
    const start = caret - typed[0].length;
    const next = `${props.value.slice(0, start)}${m.insert} ${props.value.slice(caret)}`;
    props.onValue(next);
    props.onPick?.(m);
    const to = start + m.insert.length + 1;
    setCaret(to);
    requestAnimationFrame(() => area.current?.setSelectionRange(to, to));
  };
  const parts = tokens(props.value, props.mentions);

  if (editing)
    return (
      <div className="relative">
        <Textarea
          ref={area}
          autoFocus
          aria-label="What happens"
          value={props.value}
          maxLength={300}
          rows={2}
          placeholder={props.placeholder}
          disabled={props.locked}
          onChange={(e) => (props.onValue(e.target.value), setCaret(e.target.selectionStart ?? e.target.value.length), setAt(0))}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (listing) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") return (e.preventDefault(), setAt((i) => (i + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length));
              if (e.key === "Enter" || e.key === "Tab") return (e.preventDefault(), pick(options[at % options.length]));
            }
            if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
              e.preventDefault();
              setEditing(false);
            }
          }}
          className="text-sm"
        />
        {listing && <MentionList label="Cast, props and place" options={options} at={at % options.length} fileUrl={props.fileUrl} onPick={pick} className="top-full left-0 mt-1" />}
        <span className="mt-1 block text-[11px] text-muted-foreground">Type @ to name the cast, a prop or the place.</span>
      </div>
    );

  return (
    <div
      role="textbox"
      aria-label="What happens"
      aria-readonly={props.locked}
      tabIndex={props.locked ? -1 : 0}
      onClick={() => !props.locked && setEditing(true)}
      onKeyDown={(e) => !props.locked && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setEditing(true))}
      className={cn("min-h-16 w-full cursor-text rounded-lg border border-input px-2.5 py-2 text-sm leading-7 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30", props.locked && "cursor-not-allowed opacity-50")}
    >
      {!props.value && <span className="text-muted-foreground">{props.placeholder}</span>}
      {parts.map((p, i) =>
        p.m ? (
          <span key={i} ref={swap === i ? swapRef : undefined} className="relative inline-block">
            <button
              type="button"
              aria-expanded={swap === i}
              disabled={props.locked}
              title={p.m.on === false ? `${p.m.name} is not in the shot: drag it onto Who, click it on the shelf, or pick it with @. A click here swaps it` : `Swap ${p.m.name} for someone or something else`}
              onClick={(e) => (e.stopPropagation(), setSwap(swap === i ? null : i))}
              className={cn(chip(p.m.on !== false), "mx-0.5 align-baseline", p.m.on === false && "border-dashed")}
            >
              {p.m.name}
            </button>
            {swap === i && (
              <MentionList
                label={`Swap ${p.m.name}`}
                options={props.mentions.filter((m) => m.kind === p.m!.kind && m.key !== p.m!.key)}
                fileUrl={props.fileUrl}
                onPick={(m) => (props.onValue(props.value.slice(0, p.at) + m.insert + props.value.slice(p.at + p.text.length)), props.onPick?.(m), setSwap(null))}
                className="top-full left-0 mt-1"
              />
            )}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </div>
  );
}

// A chip in the composer's row: its label, and a click opens its panel under it. One is open at a time
// (the row keeps which).
export function PopChip(props: { label: React.ReactNode; title?: string; on?: boolean; open: boolean; onOpen: (open: boolean) => void; disabled?: boolean; children: React.ReactNode; className?: string; dashed?: boolean }) {
  const ref = useOutside(props.open, () => props.onOpen(false));
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={props.open} aria-haspopup="dialog" disabled={props.disabled} title={props.title} onClick={() => props.onOpen(!props.open)} className={cn(chip(!!props.on), "inline-flex max-w-64 items-center gap-1", props.dashed && "border-dashed")}>
        <span className="truncate">{props.label}</span>
        <ChevronDown className="size-3 shrink-0 opacity-70" />
      </button>
      {props.open && (
        <div role="dialog" aria-label={props.title} className={cn("absolute top-full left-0 z-30 mt-1.5 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 rounded-md border bg-background p-2.5 text-xs shadow-md", props.className)}>
          {props.children}
        </div>
      )}
    </div>
  );
}

// How a line sits in the shot: words a second against an unhurried 2.5 (fits), up to 3.3 (tight),
// faster than that the take rushes or cuts it (too fast).
export function pace(text: string, seconds: number) {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const rate = words / Math.max(1, seconds);
  return { words, rate, verdict: rate <= 2.5 ? "fits" : rate <= 3.3 ? "tight" : "too fast" } as const;
}

export function PaceMeter(props: { text: string; seconds: number }) {
  const p = pace(props.text, props.seconds);
  if (!p.words) return <span className="text-muted-foreground">No line: they say nothing.</span>;
  const tone = p.verdict === "fits" ? "bg-primary" : p.verdict === "tight" ? "bg-tone-yellow" : "bg-destructive";
  return (
    <div className="flex items-center gap-2" role="meter" aria-label="Pace" aria-valuemin={0} aria-valuemax={4} aria-valuenow={Math.round(p.rate * 10) / 10} aria-valuetext={p.verdict}>
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full transition-all", tone)} style={{ width: `${Math.min(100, (p.rate / 4) * 100)}%` }} />
      </div>
      <span className={cn("shrink-0", p.verdict === "too fast" ? "text-destructive" : p.verdict === "tight" ? "text-foreground" : "text-muted-foreground")}>
        {p.verdict} · {p.words} word{p.words === 1 ? "" : "s"} in {Math.round(props.seconds * 10) / 10} s
      </span>
    </div>
  );
}

// Optional details: what most shots leave alone. Closed, it says how many parts are set; open, one
// part at a time; Reset puts them all back.
export type Detail = { id: string; label: string; hint: string; selected: boolean; body: React.ReactNode };
export function OptionalDetails(props: { details: Detail[]; open: boolean; onOpen: (open: boolean) => void; onReset: () => void; locked?: boolean }) {
  const [part, setPart] = useState<string | null>(null);
  const n = props.details.filter((d) => d.selected).length;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <AdvancedToggle label="Optional details" summary={n ? `${n} set` : "beats, chain, guide, frames, sheet"} open={props.open} onClick={() => props.onOpen(!props.open)} />
        <Button type="button" size="sm" variant="ghost" className="ml-auto" disabled={!n || props.locked} onClick={props.onReset} title="Put every optional detail back as a new shot has it">
          <RotateCcw data-icon="inline-start" />
          Reset
        </Button>
      </div>
      <p className="max-w-prose text-xs leading-5 text-muted-foreground">Optional: the beats as the camera moves, a chain of keys, what guides the take, stopping after the frames, the shot&apos;s own sheet. Most shots leave them alone.</p>
      {props.open && (
        <div className="flex flex-col rounded-lg border">
          {props.details.map((d) => (
            <div key={d.id} className="border-b last:border-b-0">
              <button type="button" aria-expanded={part === d.id} onClick={() => setPart(part === d.id ? null : d.id)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-accent/40">
                <ChevronDown className={cn("size-3 shrink-0 text-muted-foreground transition-transform", part !== d.id && "-rotate-90")} />
                <span className="text-foreground">{d.label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{d.hint}</span>
                {d.selected && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label="set" />}
              </button>
              {part === d.id && <div className="px-2.5 pt-1 pb-2.5">{d.body}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
