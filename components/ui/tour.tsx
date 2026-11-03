"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./button";

// A short guided tour over the real UI: each step rings one element (marked data-tour="<id>"),
// scrolls it into view and says what it is for in a card beside it. Generic: any screen passes
// its own steps. before() runs first (open a tab, switch a view) so the target is on screen; a
// target that is not there gets its card in the middle with no ring. Esc closes, arrows move.
export type TourStep = { target: string; title: string; body: string; before?: () => void };

const PAD = 6;
const CARD_W = 320;

export function Tour(props: { steps: TourStep[]; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const step = props.steps[at];
  const last = at === props.steps.length - 1;
  const find = useCallback(() => (step ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null), [step]);

  // Each step: its before(), then its target scrolled into view and focus on the card.
  useEffect(() => {
    if (!step) return;
    step.before?.();
    const t = setTimeout(() => {
      find()?.scrollIntoView({ block: "center", behavior: "smooth" });
      card.current?.focus();
    }, 60);
    return () => clearTimeout(t);
  }, [step, find]);

  // The ring follows the target while the page scrolls, resizes or the target moves.
  useLayoutEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = find();
      const r = el && el.offsetParent !== null ? el.getBoundingClientRect() : null;
      setRect((old) => (r && old && r.x === old.x && r.y === old.y && r.width === old.width && r.height === old.height ? old : r));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [find]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
      else if (e.key === "ArrowRight") setAt((a) => Math.min(props.steps.length - 1, a + 1));
      else if (e.key === "ArrowLeft") setAt((a) => Math.max(0, a - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [props]);

  if (!step || typeof document === "undefined") return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(CARD_W, vw - 24);
  // The card below the target when there is room, else above, else in the middle; kept on screen.
  const pos = rect
    ? (() => {
        const left = Math.min(Math.max(12, rect.left), vw - w - 12);
        const below = rect.bottom + PAD + 10;
        if (below + 170 < vh) return { left, top: below };
        const above = rect.top - PAD - 10 - 170;
        return above > 12 ? { left, top: above } : { left, top: Math.max(12, vh / 2 - 85) };
      })()
    : { left: vw / 2 - w / 2, top: vh / 2 - 85 };

  return createPortal(
    <div className="fixed inset-0 z-[100]" aria-hidden={false}>
      {/* Clicks outside the card close the tour; the ring's shadow dims everything else. */}
      <button type="button" aria-label="Close the tour" onClick={props.onClose} className={rect ? "absolute inset-0 cursor-default" : "absolute inset-0 cursor-default bg-black/55"} />
      {rect && (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-lg ring-2 ring-primary transition-all duration-200"
          style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2, boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.55)" }}
        />
      )}
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label={step.title}
        tabIndex={-1}
        className="absolute flex flex-col gap-2 rounded-xl border bg-background p-4 shadow-xl outline-none transition-all duration-200"
        style={{ left: pos.left, top: pos.top, width: w }}
      >
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">{step.title}</h3>
          <span className="font-mono text-[11px] text-muted-foreground">
            {at + 1} of {props.steps.length}
          </span>
        </div>
        <p aria-live="polite" className="text-sm leading-snug text-muted-foreground">
          {step.body}
        </p>
        <div className="mt-1 flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={props.onClose}>
            Close
          </Button>
          <span className="ml-auto" />
          <Button size="sm" variant="outline" disabled={at === 0} onClick={() => setAt(at - 1)}>
            Back
          </Button>
          <Button size="sm" onClick={() => (last ? props.onClose() : setAt(at + 1))}>
            {last ? "Done" : "Next"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default Tour;
