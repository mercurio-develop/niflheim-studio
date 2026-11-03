"use client";

import { useCallback, useEffect, useRef } from "react";

// A gizmo drag fires on every pointer move (120+ a second on a fast mouse), and each one set the
// shot's state and re-rendered the whole viewer, so the drag lagged behind the mouse. This hands
// fn only the last call of each animation frame: one render per drawn frame, never a stale one.
export function usePerFrame<A extends unknown[]>(fn: (...args: A) => void) {
  const latest = useRef(fn);
  useEffect(() => void (latest.current = fn));
  const pending = useRef<A | null>(null);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return useCallback((...args: A) => {
    pending.current = args;
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const a = pending.current;
      pending.current = null;
      if (a) latest.current(...a);
    });
  }, []);
}
