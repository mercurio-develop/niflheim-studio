"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getProject, lockCamera } from "@/lib/store";
import { cameraWords } from "../camera-words";

// Lock the camera line of a take that worked: its camera sentence and its move are kept on the shot,
// and the next takes reuse them while only the action changes.
export async function lockTakeCamera(id: string, raw: unknown) {
  const i = z.number().int().min(0).parse(raw);
  const p = await getProject(id);
  const t = p?.shot?.takes[i];
  if (!t) throw new Error("No such take.");
  const sentence = cameraWords(t.prompt ?? "");
  if (!sentence) throw new Error("This take has no camera line to lock (it was shot before takes kept their prompt).");
  await lockCamera(id, { sentence, move: t.setup?.move ?? "", take: i });
  revalidatePath(`/p/${id}/shot`);
}

export async function unlockCamera(id: string) {
  await lockCamera(id, null);
  revalidatePath(`/p/${id}/shot`);
}
