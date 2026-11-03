"use client";

import { useContext } from "react";
import type { Job, LayoutClip } from "@/lib/store";
import { ShotFrameContext } from "./shot-camera";

// The camera move drawn as a clay clip, every frame, for Layout-to-Render takes: a read-only
// preview. One Shoot draws it (in the browser, when the move or the stage changed). Shown inside the
// shot's Advanced fold only, unless it failed.
export function ClayClip(props: { projectId: string; layout: LayoutClip | null; current: boolean; job?: Job }) {
  const fold = useContext(ShotFrameContext);
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  if (fold && !fold.advanced && props.job?.status !== "error") return null;
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Camera guide (grey)</span>
        <span className="text-xs text-muted-foreground">
          {props.layout ? (props.current ? `${props.layout.source === "upload" ? "imported · " : ""}${props.layout.frames} frames · up to date` : props.layout.source === "upload" ? "imported, shorter than the shot now" : "the move or the stage changed since it was drawn") : "drawn by Shot for Camera move takes"}
        </span>
      </div>
      {props.layout && <video src={file(props.layout.clip)} controls loop muted playsInline preload="metadata" className="aspect-[768/448] w-full max-w-md rounded-md border bg-black" />}
      {props.job?.status === "running" && <p className="text-xs text-muted-foreground">Joining the clip…</p>}
      {props.job?.status === "error" && <p className="text-xs text-destructive">The camera guide failed: {props.job.error}. Until it is drawn, Camera move takes follow the frames.</p>}
      {props.layout && !props.current && <p className="text-xs text-muted-foreground">Out of date: Shot draws it again.</p>}
    </div>
  );
}
