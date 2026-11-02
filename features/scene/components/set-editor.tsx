"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingDots } from "@/components/loading-dots";
import { SectionFire } from "@/components/section";
import { Editor, type EditorOps } from "@/features/character/components/editor";
import type { Job, SetData, Version } from "@/lib/store";
import { pickSet, rebuildStage } from "../actions/scene";
import { cancelSetEdit, editSet, maskSetPart, restyleSet, setEditJob, undoSetEdit } from "../actions/set-edit";

const CHIPS = ["table", "chair", "counter", "window", "door", "lamp"];

// The character editor on the picked set picture: brush or find a thing, change / add / remove
// it, or restyle the whole picture (../actions/set-edit.ts). Each edit is a new picture in the
// options; Use this picks the one shown and rebuilds the 3D stage from it. Undo goes back one edit.
export function SetEditor(props: { projectId: string; set: SetData; style: string; onClose: () => void }) {
  const s = props.set;
  const id = props.projectId;
  const router = useRouter();
  // As pictureOf in set-edit.ts: the newest edit of the picked painting, else the painting.
  const own = !!s.edit && (s.edit.base === s.image || s.edit.versions.some((v) => v.image === s.image));
  const edit = own ? s.edit! : null;
  const last = edit?.versions.at(-1);
  const image = last?.image ?? s.image!;
  const before = edit && last ? (edit.versions.at(-2)?.image ?? edit.base) : null;
  const version: Version = { image, label: last?.label ?? "The set picture", parts: edit?.parts ?? {} };

  // The scene page does not pass the set-edit job: read it here, and every 2 s while it runs
  // refresh the page too, so the finished edit (set.edit) comes in with the last read.
  const [job, setJob] = useState<Job | null>(null);
  const poll = useCallback(() => setEditJob(id).then(setJob), [id]);
  useEffect(() => void poll(), [poll]);
  const running = job?.status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => poll().then(() => router.refresh()), 2000);
    return () => clearInterval(t);
  }, [running, poll, router]);

  // One job runs every set edit: which kind it is, for the editor's loader and labels.
  const slot = job?.detail?.startsWith("Finding") ? "mask" : job?.detail?.startsWith("Repainting") ? "restyle" : "brush";
  const then = (fn: () => Promise<unknown>) => () => fn().finally(poll);
  const send = (kind: "change" | "add" | "remove") => (form: FormData) => {
    form.set("kind", kind);
    form.set("text", String(form.get(kind === "add" ? "thing" : "change") ?? ""));
    return then(() => editSet(id, form))();
  };

  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const use = () => {
    setError(null);
    start(() => pickSet(id, image).then(props.onClose, (e: Error) => setError(e.message)));
  };
  const inUse = s.image === image && s.stage?.image === image;

  const ops: EditorOps = {
    noun: "set",
    frame: "aspect-[7/4] max-w-full",
    chips: CHIPS,
    examples: { change: "turned to face the room", add: "a potted fern on the floor" },
    mask: (part) => then(() => maskSetPart(id, part))(),
    change: send("change"),
    add: send("add"),
    remove: send("remove"),
    restyle: (style) => then(() => restyleSet(id, style))(),
    // The undone picture may have been the set's: then the one before is picked and its stage rebuilt.
    undo: then(async () => {
      const r = await undoSetEdit(id);
      if (r.stale) await rebuildStage(id);
    }),
    cancel: () => cancelSetEdit(id).finally(poll),
    footer: (
      <SectionFire hint={error ?? (inUse ? "This picture is the set now." : "Keeps the picture shown as the set and rebuilds its 3D stage; the old picture stays in the options.")}>
        <Button type="button" variant="ghost" size="lg" onClick={props.onClose}>
          <X data-icon="inline-start" />
          Close
        </Button>
        <Button type="button" size="lg" disabled={pending || running || inUse} onClick={use}>
          {pending ? <LoadingDots /> : null}
          Use this
          <ArrowRight data-icon="inline-end" />
        </Button>
      </SectionFire>
    ),
  };

  return (
    <Editor
      projectId={id}
      target="set"
      title={{ n: "", title: "Edit the set picture", line: "Find or paint what to change, say what it becomes, or restyle the whole picture. Use this rebuilds the stage from it." }}
      version={version}
      parentImage={before}
      moves={{ undo: last ? 0 : null, redo: null }}
      style={s.style || props.style}
      jobs={job ? { [slot]: job } : {}}
      ops={ops}
    />
  );
}
