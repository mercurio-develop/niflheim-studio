"use client";

import type { CameraMove } from "@/lib/camera";

// The camera move as the viewer has it now (ShotCamera's own state), for the key and clay capture
// (ShotKeyframes). The viewer saves its move 400 ms after a change and the page gets it back after
// that; the capture read the saved one and saved it first, so Paint key 1 right after a new pose or
// move painted the old one and put it back.
let live: { projectId: string; move: CameraMove } | null = null;
export function publishMove(projectId: string, move: CameraMove) {
  live = { projectId, move };
}

// Read when a capture starts, not on every change: subscribing re-rendered the keyframes panel (and
// recomputed every frame of the move) on each drag or fly tick, and the viewer stuttered.
export const liveMove = (projectId: string) => (live?.projectId === projectId ? live.move : null);
