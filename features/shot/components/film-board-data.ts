"use server";

import { allShots, getProject, SHOT_FIELDS, type Project } from "@/lib/store";
import { keysProblem, suggestedKind } from "../state";

// One row of the Film board: what the shot needs to run its steps (as Make all plans it) and what
// it has made so far: its keys, its takes (newest last) and the one chosen.
export type BoardShot = {
  id: string;
  name: string;
  kind: "camera" | "character";
  beats: { start: string; then?: string; end?: string };
  expression: string | undefined;
  keys: string[];
  keysFresh: boolean;
  takes: { video: string; strip?: string; draft: boolean }[];
  picked: number | null;
  pickedBy?: "auto" | "you";
};

export async function boardShots(id: string): Promise<BoardShot[]> {
  const p = await getProject(id);
  if (!p) throw new Error("Project not found.");
  return allShots(p).map((s) => {
    // The shot's own fields only: a stashed shot without keyframes must not read the active one's.
    const q = { ...p, ...Object.fromEntries(SHOT_FIELDS.map((f) => [f, s[f]])) } as Project;
    return {
      id: s.id,
      name: s.name,
      kind: s.shot?.kind ?? suggestedKind(q),
      beats: s.shot?.beats ?? { start: s.shot?.action ?? "" },
      expression: s.shot?.expression,
      keys: (s.keyframes?.keys ?? []).filter((k): k is string => !!k),
      keysFresh: !keysProblem(q),
      takes: (s.shot?.takes ?? []).map((t) => ({ video: t.video, strip: t.strip, draft: !!t.draft })),
      picked: s.shot?.picked ?? null,
      pickedBy: s.shot?.pickedBy,
    };
  });
}
