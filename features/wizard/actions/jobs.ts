"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { cancelJob } from "@/lib/jobs";
import { getProject } from "@/lib/store";

const Id = z.string().regex(/^[a-z0-9]{6,16}$/);
const Key = z.string().regex(/^[a-z0-9:_-]{1,80}$/i);

// Cancel from the job strip: a running job stops, a waiting one leaves the queue.
export async function cancelProjectJob(rawId: unknown, rawKey: unknown) {
  const id = Id.parse(rawId);
  const key = Key.parse(rawKey);
  const p = await getProject(id);
  if (!p?.jobs[key]) throw new Error("No such job.");
  await cancelJob(id, key);
  revalidatePath(`/p/${id}`, "layout");
}
