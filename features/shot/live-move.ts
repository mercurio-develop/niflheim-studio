"use client";

import { useSyncExternalStore } from "react";
import type { CameraMove } from "@/lib/camera";

// The camera move as the viewer has it now (ShotCamera's own state), for the key and clay capture
// (ShotKeyframes). The viewer saves its move 400 ms after a change and the page gets it back after
// that; the capture read the saved one and saved it first, so Paint key 1 right after a new pose or
// move painted the old one and put it back.
let live: { projectId: string; move: CameraMove } | null = null;
const heard = new Set<() => void>();

export function publishMove(projectId: string, move: CameraMove) {
  live = { projectId, move };
  heard.forEach((f) => f());
}

const listen = (f: () => void) => (heard.add(f), () => void heard.delete(f));
export const useLiveMove = (projectId: string) =>
  useSyncExternalStore(
    listen,
    () => (live?.projectId === projectId ? live.move : null),
    () => null,
  );
