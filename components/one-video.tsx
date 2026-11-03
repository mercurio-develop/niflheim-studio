"use client";

import { useEffect } from "react";

// One video plays at a time, app-wide. Takes, the board, the reel and the clay preview each had
// their own player, several with autoplay and sound: they ran over each other. Here a video that
// starts pauses every other one; one that leaves the view (another tab or section, a pane hidden,
// scrolled away) or a hidden browser tab stops.
// data-play-group: videos that play together on purpose and count as one (Compare's A and B, the
// reel's two crossfade players). data-preview: a muted hover thumbnail, left out on both sides.
const group = (v: HTMLVideoElement) => v.dataset.playGroup ?? v;
const preview = (v: HTMLVideoElement) => v.dataset.preview !== undefined;

export function OneVideo() {
  useEffect(() => {
    const onPlay = (e: Event) => {
      const v = e.target as HTMLVideoElement;
      if (!(v instanceof HTMLVideoElement) || preview(v)) return;
      for (const o of document.querySelectorAll("video")) if (o !== v && !preview(o) && group(o) !== group(v) && !o.paused) o.pause();
    };
    // A video out of view (display: none reads as not intersecting too) stops.
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (!e.isIntersecting) (e.target as HTMLVideoElement).pause();
    });
    const watch = (root: ParentNode) => root.querySelectorAll("video").forEach((v) => seen.observe(v));
    const added = new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLVideoElement) seen.observe(n);
      else if (n instanceof Element) watch(n);
    });
    const hidden = () => document.hidden && document.querySelectorAll("video").forEach((v) => v.pause());
    document.addEventListener("play", onPlay, true);
    document.addEventListener("visibilitychange", hidden);
    watch(document);
    added.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("play", onPlay, true);
      document.removeEventListener("visibilitychange", hidden);
      seen.disconnect();
      added.disconnect();
    };
  }, []);
  return null;
}
