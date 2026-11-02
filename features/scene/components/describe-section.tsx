"use client";

import { useMemo, useState, useTransition } from "react";
import { ArrowRight, Brush, ImageUp, Sparkles, TriangleAlert, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FadeImage } from "@/components/fade-image";
import { LoadingDots } from "@/components/loading-dots";
import { SectionTitle } from "@/components/section-title";
import { Section, SectionFire } from "@/components/section";
import type { Job, SetData } from "@/lib/store";
import { STYLES } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { expandSetPrompt } from "../actions/expand";
import { paintSet, pickSet, uploadSet } from "../actions/scene";
import { composeSetPrompt } from "../prompt";
import { SCENE_TEMPLATES } from "../templates";
import { chip } from "./chip";
import { SetEditor } from "./set-editor";


// Describe the place (or upload your own painting), then pick one of 2 or 4 paintings; picking
// builds its 3D stage below. The prompt is composed into a stage plate (../prompt.ts) and what
// will be sent is shown.
export function DescribeSection(props: { projectId: string; set: SetData | null; style: string; job?: Job; locked: boolean }) {
  const s = props.set;
  const [prompt, setPrompt] = useState(s?.prompt ?? "");
  const [style, setStyle] = useState(s?.style || props.style);
  const [count, setCount] = useState<2 | 4>(s?.count === 2 ? 2 : 4);
  const [sameSeed, setSameSeed] = useState(false);
  const composed = useMemo(() => composeSetPrompt(prompt, style), [prompt, style]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const running = props.job?.status === "running";
  const busy = pending || running || props.locked;
  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    start(() => fn().then(() => {}, (e: Error) => setError(e.message)));
  };
  // Expand: an LLM writes the short idea out as a full place (../actions/expand.ts); the short text
  // is kept so Undo can put it back. A failure leaves the box as it was, with a short message.
  const [expanding, setExpanding] = useState(false);
  const [short, setShort] = useState<string | null>(null);
  const expand = async () => {
    const text = prompt;
    setError(null);
    setExpanding(true);
    const r = await expandSetPrompt(props.projectId, text, style).catch(() => ({ ok: false as const, error: "Could not expand the place. Try again." }));
    setExpanding(false);
    if (!r.ok) return setError(r.error);
    setShort(text);
    setPrompt(r.text);
  };
  const painting = running && !!props.job?.detail?.startsWith("Painting");
  const options = s?.options ?? [];
  const earlier = (s?.paintings ?? []).filter((p) => !options.includes(p));
  // The picked picture opens the character editor (set-editor.tsx); only PNG pictures can be edited.
  const [editing, setEditing] = useState(false);
  const editable = !!s?.image && /\.png$/.test(s.image);
  const editButton = (p: string) =>
    s?.image === p &&
    editable && (
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setEditing(true)} className="absolute top-2 right-2 bg-background/80 backdrop-blur">
        <Brush data-icon="inline-start" />
        Edit
      </Button>
    );

  return (
    <Section
      id="describe"
      n="1"
      tone="bg-tone-yellow"
      title="Describe"
      line="Where does the shot happen? Paint it from a prompt, or upload your own painting."
      open={!s?.image || running}
      summary={
        s?.image && (
          <>
            <FadeImage src={file(s.image)} alt="The chosen painting" className="h-8 w-14 rounded-sm border object-cover" />
            <span className="truncate text-xs">{s.prompt || "Your painting"} · open for another place</span>
          </>
        )
      }
      className="nifl-enter"
      style={{ "--i": 1 } as React.CSSProperties}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (prompt.trim().length >= 3) run(() => paintSet(props.projectId, prompt, style, { count, sameSeed }));
        }}
      >
        <label htmlFor="set-prompt" className="sr-only">
          Describe the place
        </label>
        <Textarea
          id="set-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={short !== null ? 6 : 3}
          disabled={expanding}
          aria-busy={expanding}
          placeholder="The place, near to far: what is on the ground in front, what stands along the sides, what fades away in the distance. Light and weather too."
          className="resize-none text-base"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
          }}
        />
        {(prompt.trim().length >= 3 || short !== null) && (
          <div className="-mt-1 flex flex-wrap items-center gap-2">
            {prompt.trim().length >= 3 && (
              <Button type="button" variant="outline" size="sm" disabled={busy || expanding} onClick={expand}>
                {expanding ? <LoadingDots /> : <Sparkles data-icon="inline-start" />}
                {expanding ? "Expanding" : "Expand"}
              </Button>
            )}
            {short !== null && !expanding && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setPrompt(short);
                  setShort(null);
                }}
              >
                <Undo2 data-icon="inline-start" />
                Undo
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              {expanding ? "Writing the place out: ground, depth, light, weather (~10-30 s)" : short !== null ? "Expanded: edit it freely, or undo to your short text" : "Write the place out in full: ground, depth, light, weather"}
            </span>
          </div>
        )}
        <div className="-mt-1 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Try a place</span>
          {SCENE_TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={prompt === t.prompt && style === t.style}
              className={chip(prompt === t.prompt && style === t.style)}
              onClick={() => {
                setPrompt(t.prompt);
                setStyle(t.style);
                setShort(null);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Options: one label column, one control column, as in the character's Describe. */}
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3 pt-1">
          <span className="text-xs text-muted-foreground">Your own</span>
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <label className={cn("inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-sm text-muted-foreground transition-colors hover:bg-card hover:text-foreground", busy && "pointer-events-none opacity-50")}>
              <ImageUp className="size-3.5" />
              Upload a painting
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  const form = new FormData();
                  form.set("image", f);
                  run(() => uploadSet(props.projectId, form));
                }}
              />
            </label>
            <span className="text-xs text-muted-foreground">optional: wide, eye-level, open floor in front</span>
          </div>

          <span className="text-xs text-muted-foreground">Style</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {STYLES.map((x) => (
              <button key={x.id} type="button" aria-pressed={style === x.id} className={chip(style === x.id)} onClick={() => setStyle(x.id)}>
                {x.label}
              </button>
            ))}
          </div>

          <span className="text-xs text-muted-foreground">Options</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {([2, 4] as const).map((n) => (
              <button key={n} type="button" aria-pressed={count === n} className={chip(count === n)} onClick={() => setCount(n)}>
                {n}
              </button>
            ))}
            {s?.seed !== undefined && (
              <label className="ml-2 inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <input type="checkbox" checked={sameSeed} onChange={(e) => setSameSeed(e.target.checked)} className="accent-primary" />
                same seed (see what your words change)
              </label>
            )}
          </div>
        </div>

        {prompt.trim().length >= 3 && (
          <div className="flex flex-col gap-1.5">
            {composed.warnings.map((w) => (
              <p key={w} className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <TriangleAlert className="mt-px size-3.5 shrink-0 text-tone-yellow" />
                {w}
              </p>
            ))}
            <details className="group text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">What will be sent</summary>
              <p className="mt-1.5 rounded-md border bg-card/40 p-2 font-mono text-[11px] leading-relaxed">{composed.text}</p>
            </details>
          </div>
        )}

        <SectionFire hint={`~${10 + count * 5} s for ${count} options · pick one to build its stage · earlier paintings are kept`}>
          <Button type="submit" size="lg" disabled={busy || expanding || prompt.trim().length < 3}>
            {pending && !running ? <LoadingDots /> : null}
            Paint the set
            <ArrowRight data-icon="inline-end" />
          </Button>
        </SectionFire>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </form>

      {(!!options.length || painting) && (
        <div className="flex flex-col gap-3">
          <SectionTitle n="" tone="bg-tone-yellow" title="Pick one" line="Empty, a floor in front, near-middle-far depth: the one that reads most like a stage. Its 3D stage is built when you pick it." />
          <div className={cn("grid gap-3", (painting ? count : options.length) === 2 ? "sm:grid-cols-2" : "grid-cols-2")}>
            {(painting ? Array.from({ length: count }, () => "") : options).map((p, i) =>
              p ? (
                <div key={p} className="relative">
                  <button
                    data-land
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => pickSet(props.projectId, p))}
                    className={cn("group relative w-full overflow-hidden rounded-lg border bg-card transition-colors hover:border-ring/60", s?.image === p && "border-primary")}
                    aria-label={s?.image === p ? "Chosen painting" : `Use option ${i + 1}`}
                  >
                    <FadeImage src={file(p)} alt={`Set option ${i + 1}`} className="aspect-[7/4] w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" />
                    <span className="absolute inset-x-2 bottom-2 flex items-center justify-between">
                      <span className="rounded border bg-background/80 px-1.5 font-mono text-[11px] text-muted-foreground backdrop-blur">{s?.image === p ? "chosen" : `0${i + 1}`}</span>
                      <span className="rounded-md bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">Build this stage</span>
                    </span>
                  </button>
                  {editButton(p)}
                </div>
              ) : (
                <div key={i} className="nifl-loading aspect-[7/4] rounded-lg border border-primary/20" />
              ),
            )}
          </div>
        </div>
      )}

      {editing && s?.image && editable && (
        <SetEditor projectId={props.projectId} set={s} style={props.style} onClose={() => setEditing(false)} />
      )}

      {!!earlier.length && (
        <div className="flex flex-col gap-3">
          <SectionTitle n="" tone="bg-tone-yellow" title="Earlier paintings" line="Pick one to build its stage instead." />
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {[...earlier].reverse().map((p) => (
              <div key={p} className="relative">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => pickSet(props.projectId, p))}
                  className={cn("group relative w-full overflow-hidden rounded-md border bg-card transition-colors hover:border-ring/60", s?.image === p && "border-primary")}
                  aria-label={s?.image === p ? "Chosen painting" : "Use this painting"}
                >
                  <FadeImage src={file(p)} alt="" className="aspect-[7/4] w-full object-cover" />
                </button>
                {editButton(p)}
              </div>
            ))}
          </div>
        </div>
      )}
    </Section>
  );
}
