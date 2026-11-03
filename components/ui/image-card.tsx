"use client";

import { useState } from "react";
import { Button } from "./button";
import { cn } from "@/lib/utils";

// A picture with the same three rows under it in every list of pictures (turnaround views, pose
// views): the title and its version, the actions (Again, Fix), then the prompt. Every row is always
// there, so the cards in a row line up whatever each one holds.
// media: the picture and what sits on it (full-screen button, loader); mediaClassName dims or
// tints its frame. land: the particles gather onto it when a result lands (particle-field).
export function ImageCard(props: {
  media: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  error?: string | null;
  mediaClassName?: string;
  land?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <li className={cn("flex min-w-0 flex-col gap-1", props.className)} style={props.style}>
      <div data-land={props.land || undefined} className={cn("relative overflow-hidden rounded-xl border bg-card", props.mediaClassName)}>
        {props.media}
      </div>
      <div className="flex min-h-6 min-w-0 items-baseline gap-1.5 pt-0.5 text-sm">
        <span className="truncate">{props.title}</span>
        {props.meta && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{props.meta}</span>}
      </div>
      <div className="-ml-2 flex min-h-8 flex-wrap items-center">{props.actions}</div>
      <div className="min-h-5 text-xs">{props.footer}</div>
      {props.error && <p className="text-xs text-destructive">{props.error}</p>}
    </li>
  );
}

// The prompt row of an ImageCard: folded to "Prompt", open to the words the picture is painted
// from, editable, with Reset once changed. Uncontrolled unless open and onToggle are given (a
// prompt fetched from the server opens when it arrives).
export function PromptFold(props: {
  label: string;
  value: string | undefined;
  onChange: (text: string) => void;
  onReset: () => void;
  changed: boolean;
  open?: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  rows?: number;
}) {
  const [own, setOwn] = useState(false);
  const open = props.open ?? own;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => (props.onToggle ? props.onToggle() : setOwn(!own))}
        className="self-start text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        {open ? "Hide prompt" : "Prompt"}
      </button>
      {open && props.value !== undefined && (
        <>
          <textarea
            aria-label={props.label}
            rows={props.rows ?? 6}
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {props.changed && (
            <Button variant="ghost" size="sm" className="self-start" onClick={props.onReset}>
              Reset
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export default ImageCard;
