"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ShotKind } from "@/lib/store";
import { promptParts } from "../actions/shot";
import { joinParts, PROMPT_PARTS, type PromptPart, type PromptParts } from "../ingredients";
import type { Says } from "./shot-row";

type Beats = { start: string; then: string; end: string };

const LABELS: Record<PromptPart, { label: string; rows: number; hint: string }> = {
  sheet: { label: "Sheet", rows: 6, hint: "The reference sheet said cell by cell" },
  place: { label: "Place", rows: 2, hint: "The framing and the place" },
  who: { label: "Who", rows: 2, hint: "Who it is about, said once with their description" },
  action: { label: "Action", rows: 4, hint: "What happens; its first sentence is the composer's “what happens”" },
  line: { label: "Line", rows: 2, hint: "What they say, their manner and voice" },
  style: { label: "Style", rows: 2, hint: "The look and the focus" },
  negative: { label: "Negative", rows: 2, hint: "What the take should avoid" },
};

const sentenceAt = (x: string) => x.match(/^(.+?)\.(?:\s|$)/)?.[1]?.trim();
const saidOf = (x: string) => x.match(/says: "(.*?)"/)?.[1]?.replace(/\.$/, "").trim();

// What the model is told, under the player: closed, one line; open, one box per part of the next
// take's prompt (sheet for a Character take, place, who, action, line, style, negative). The parts
// follow the composer as it is typed; an edited part replaces the built one for the next take only
// (the parent clears `edits` once that take is sent) and says its words back to the composer (what
// happens first, the line). Back to the tested prompt drops the edits and the composer's
// changes made through them.
export function ModelPrompt(props: { projectId: string; kind: ShotKind; beats: Beats; expression: string; says: Says; version: string; locked?: string; edits: PromptParts; onEdits: (x: PromptParts) => void; onBeats: (b: Beats) => void; onSays: (s: Says) => void }) {
  const [open, setOpen] = useState(false);
  const [built, setBuilt] = useState<PromptParts>({});
  const [copied, setCopied] = useState(false);
  // The composer as it was before the first edit, for Back to the tested prompt.
  const before = useRef<{ beats: Beats; says: Says } | null>(null);
  const edited = Object.keys(props.edits).length > 0;
  useEffect(() => {
    if (!edited) before.current = null;
  }, [edited]);
  const { start, then, end } = props.beats;
  useEffect(() => {
    if (!open || start.trim().length < 3) return;
    let live = true;
    const t = setTimeout(() => void promptParts(props.projectId, { beats: { start, then: then || undefined, end: end || undefined }, expression: props.expression || undefined, says: props.says.who ? props.says : undefined, kind: props.kind }).then((x) => live && setBuilt(x), () => {}), 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [open, props.projectId, start, then, end, props.expression, props.says, props.kind, props.version]);

  const shown: PromptParts = { ...built, ...props.edits };
  const parts = PROMPT_PARTS.filter((k) => shown[k] !== undefined);
  const edit = (k: PromptPart, value: string) => {
    if (!before.current) before.current = { beats: props.beats, says: props.says };
    const next = { ...props.edits, [k]: value };
    if (value === built[k]) delete next[k];
    props.onEdits(next);
    // Said back to the composer: the first sentence of the action is what happens first, the quoted
    // words of the line what is said.
    if (k === "action") {
      const first = sentenceAt(value);
      if (first && first.length >= 3 && first !== sentenceAt(built.action ?? "")) props.onBeats({ ...props.beats, start: first.slice(0, 300) });
    }
    if (k === "line") {
      const words = saidOf(value);
      if (words !== undefined && props.says.who && words !== saidOf(built.line ?? "")) props.onSays({ ...props.says, text: words.slice(0, 300) });
    }
  };
  const back = () => {
    if (before.current) {
      props.onBeats(before.current.beats);
      props.onSays(before.current.says);
    }
    props.onEdits({});
  };
  const copy = () => {
    const text = `${joinParts(shown)}${shown.negative ? `\n\nNegative: ${shown.negative}` : ""}`;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <details className="group rounded-md border text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-muted-foreground hover:text-foreground">
        <span>What the model is told</span>
        <span className="font-mono text-[0.625rem] uppercase tracking-wide">{props.kind === "character" ? "character take" : "camera take"}</span>
        {edited && <span className="font-mono text-[0.625rem] uppercase tracking-wide text-foreground">edited</span>}
      </summary>
      <div className="flex flex-col gap-3 border-t px-3 py-3">
        {start.trim().length < 3 ? (
          <p className="text-muted-foreground">Say what happens first: the prompt is built from it.</p>
        ) : !parts.length ? (
          <p className="text-muted-foreground">Building the prompt…</p>
        ) : (
          parts.map((k) => {
            const ro = k === "place" && !!props.locked;
            return (
              <label key={k} className="flex flex-col gap-1">
                <span className="flex items-center gap-2 font-mono text-[0.625rem] uppercase tracking-wide text-muted-foreground" title={LABELS[k].hint}>
                  {LABELS[k].label}
                  {props.edits[k] !== undefined && <span className="text-foreground">edited</span>}
                  {ro && <span>locked from a take</span>}
                </span>
                <textarea
                  aria-label={`${LABELS[k].label}: ${LABELS[k].hint}`}
                  rows={LABELS[k].rows}
                  readOnly={ro}
                  title={ro ? "Locked from a take: unlock it in Takes to change the camera" : undefined}
                  value={shown[k] ?? ""}
                  onChange={(e) => edit(k, e.target.value)}
                  className="field-sizing-content w-full resize-y rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring read-only:bg-muted read-only:text-muted-foreground"
                />
              </label>
            );
          })
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!parts.length} onClick={copy}>
            {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied ? "Copied" : "Copy"}
          </Button>
          {edited && (
            <Button type="button" variant="ghost" size="sm" onClick={back} title="Drop the edits here and the composer changes made through them">
              <Undo2 data-icon="inline-start" />
              Back to the tested prompt
            </Button>
          )}
          <span className="text-muted-foreground">{edited ? "The edits go with the next take only." : "Edit a part to change the next take."}</span>
        </div>
      </div>
    </details>
  );
}
