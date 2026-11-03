"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { SectionTitle } from "@/components/section-title";
import { cn } from "@/lib/utils";

// A step's section: numbered title, its line when open, a one-line summary when folded.
// It starts open. `open` is where work is due: the section opens again whenever it turns true (a
// job starts, nothing picked yet), but it never folds by itself: only the user folds it.
// id: an anchor for SectionNav, which opens the section before scrolling to it.
export function Section(props: {
  id?: string;
  n: string;
  tone: string;
  title: string;
  line?: string;
  summary?: React.ReactNode;
  open?: boolean;
  actions?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const due = props.open ?? true;
  const [open, setOpen] = useState(true);
  const [lastDue, setLastDue] = useState(due);
  if (due !== lastDue) {
    setLastDue(due);
    if (due) setOpen(true);
  }
  const body = useId();
  useEffect(() => {
    if (!props.id) return;
    const show = (e: Event) => (e as CustomEvent<string>).detail === props.id && setOpen(true);
    window.addEventListener(OPEN_SECTION, show);
    return () => window.removeEventListener(OPEN_SECTION, show);
  }, [props.id]);

  return (
    <section id={props.id} className={cn("flex min-w-0 scroll-mt-20 flex-col gap-3", props.className)} style={props.style}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          onClick={() => setOpen(!open)}
          className="group flex min-w-0 flex-1 items-start gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SectionTitle n={props.n} tone={props.tone} title={props.title} line={open ? props.line : undefined} />
          <ChevronDown aria-hidden className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground", !open && "-rotate-90")} />
        </button>
        {open && props.actions && <div className="flex flex-wrap gap-1">{props.actions}</div>}
      </div>
      {!open && props.summary && (
        <button type="button" onClick={() => setOpen(true)} className="flex min-w-0 items-center gap-2 text-left text-sm text-muted-foreground hover:text-foreground">
          {props.summary}
        </button>
      )}
      <div id={body} hidden={!open} className="flex min-w-0 flex-col gap-4">
        {props.children}
      </div>
    </section>
  );
}

// The step's one run: hint on the left, primary button bottom-right, at the end of the section.
export function SectionFire(props: { hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-1 flex flex-wrap items-center justify-end gap-3 border-t pt-3">
      {props.hint ? <span className="mr-auto font-mono text-[11px] text-muted-foreground">{props.hint}</span> : null}
      {props.children}
    </div>
  );
}

// SectionNav asks a section to open with this window event (detail: the section's id).
export const OPEN_SECTION = "nifl:open-section";

// Options and experiments a step does not need for its one job: folded until asked for, marked
// Advanced so it is seen, with a hint that says what is inside and that it is optional.
// `open` works like Section's: it opens again whenever it turns true and never folds by itself.
// id: an anchor for SectionNav, which opens the fold before scrolling to it (as Section does).
export function More(props: { id?: string; label?: string; summary?: string; hint?: string; open?: boolean; children: React.ReactNode }) {
  const due = props.open ?? false;
  const [open, setOpen] = useState(due);
  const [lastDue, setLastDue] = useState(due);
  if (due !== lastDue) {
    setLastDue(due);
    if (due) setOpen(true);
  }
  const body = useId();
  useEffect(() => {
    if (!props.id) return;
    const show = (e: Event) => (e as CustomEvent<string>).detail === props.id && setOpen(true);
    window.addEventListener(OPEN_SECTION, show);
    return () => window.removeEventListener(OPEN_SECTION, show);
  }, [props.id]);
  return (
    <div id={props.id} className="flex min-w-0 scroll-mt-20 flex-col gap-3 border-t pt-3">
      <AdvancedToggle label={props.label ?? "More"} summary={open ? undefined : props.summary} open={open} controls={body} onClick={() => setOpen(!open)} />
      {props.hint && <p className="-mt-1 max-w-prose text-xs leading-5 text-muted-foreground">{props.hint}</p>}
      <div id={body} hidden={!open} className="flex min-w-0 flex-col gap-4">
        {props.children}
      </div>
    </div>
  );
}

// The button every Advanced fold opens with (More, Film's Optional details): the same look in every step.
export function AdvancedToggle(props: { label: string; summary?: string; open: boolean; controls?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={props.open}
      aria-controls={props.controls}
      onClick={props.onClick}
      className="flex max-w-full min-w-0 items-center gap-2 self-start rounded-md border border-dashed px-2.5 py-1 text-sm text-foreground outline-none transition-colors hover:border-ring/60 hover:bg-card focus-visible:ring-2 focus-visible:ring-ring"
    >
      <SlidersHorizontal aria-hidden className="size-3.5 shrink-0 text-primary" />
      <span className="shrink-0 font-medium">{props.label}</span>
      <span className="shrink-0 rounded-sm bg-muted px-1 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Advanced</span>
      {props.summary && <span className="min-w-0 truncate text-xs text-muted-foreground">{props.summary}</span>}
      <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !props.open && "-rotate-90")} />
    </button>
  );
}
