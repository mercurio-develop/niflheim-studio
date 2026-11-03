import Link from "next/link";
import { Check } from "lucide-react";
import type { StepState } from "@/lib/progress";
import { STEPS, type StepSlug } from "@/lib/steps";
import { cn } from "@/lib/utils";

// The wizard as a timeline: done (accent, check), stale (made from an older step), current
// (accent ring + pulse), next (hollow). The accent line fills up to the current step.
export function StepRail(props: { projectId: string; active: StepSlug; states: Partial<Record<StepSlug, StepState>> }) {
  const at = STEPS.findIndex((s) => s.slug === props.active);
  // The line runs from the first dot's centre to the last's: half a column in from each side.
  const inset = 50 / STEPS.length;
  // A step whose page would only send you back (the one before it is not done yet) is not a link:
  // clicking it looked like nothing happened (05_submit Chrome test).
  const locked = (i: number) => i > at && i > 0 && props.states[STEPS[i - 1].slug] !== "done";
  return (
    <>
    {/* The NIFLheim lockup over the timeline on every step (there is no header bar; the Comfy
        badge floats top right, app/p/[id]/layout.tsx); it links home. The jpeg's dark field is the page background: lighten blends it (on the img
        itself: an animated wrapper isolates it and the field showed as a box). */}
    <Link href="/" aria-label="NIFLheim Studio, home" className="mx-auto -mb-4 block w-full max-w-sm">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/niflheim-logo.jpg" alt="" className="nifl-enter w-full mix-blend-lighten" />
    </Link>
    <nav aria-label="Steps" className="nifl-enter -mx-4 -mt-3 overflow-x-auto px-4 pt-6 pb-2">
      <ol className="relative flex items-start">
        <div aria-hidden className="absolute top-[1.125rem] h-0.5 rounded-full bg-border" style={{ left: `${inset}%`, right: `${inset}%` }} />
        <div
          aria-hidden
          className="absolute top-[1.125rem] h-0.5 rounded-full bg-primary transition-[width] duration-700 ease-out"
          style={{ left: `${inset}%`, width: `${(at / (STEPS.length - 1)) * (100 - 2 * inset)}%` }}
        />
        {STEPS.map((s, i) => {
          const state = props.states[s.slug] ?? "todo";
          const current = i === at;
          const dot = (
            <span
              className={cn(
                "relative z-10 flex size-9 items-center justify-center rounded-full border-2 bg-background text-xs transition-colors",
                state === "done" && "border-primary bg-primary text-primary-foreground",
                state === "stale" && "border-dashed border-primary text-primary",
                current && state !== "done" && "border-primary text-primary ring-4 ring-primary/15",
                !current && state === "todo" && "border-border text-muted-foreground",
              )}
            >
              {state === "done" ? <Check className="size-4" strokeWidth={3} /> : <span className="font-mono">{s.n}</span>}
              {current && <span className="absolute -inset-0.5 motion-safe:animate-ping rounded-full border border-primary/40 [animation-duration:2.4s]" />}
            </span>
          );
          const label = (
            <span className={cn("text-sm", current ? "font-semibold text-foreground" : "text-muted-foreground")}>
              {s.title}
              {state === "stale" && <span className="block font-mono text-[11px] text-primary">out of date</span>}
            </span>
          );
          const cls = "flex flex-1 flex-col items-center gap-2.5 text-center";
          return (
            <li key={s.slug} className="flex flex-1">
              {s.ready && !locked(i) ? (
                <Link href={`/p/${props.projectId}/${s.slug}`} className={cn(cls, "group")} aria-current={current ? "step" : undefined}>
                  {dot}
                  <span className="transition-colors group-hover:text-foreground">{label}</span>
                </Link>
              ) : (
                <span className={cn(cls, "opacity-45")} title={s.ready ? `Finish ${STEPS[i - 1].title} first` : "Soon"}>
                  {dot}
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
    </>
  );
}
