"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "./button";

// One confirm dialog for every delete in the app, in place of the browser's confirm(): what goes,
// what it takes with it, and a red button that says the action. A native <dialog> (modal, Esc and
// a click outside cancel, focus starts on Cancel so Enter never deletes by accident).
// const [dialog, ask] = useConfirm(); ... {dialog} ... if (await ask({ title, body, action })) remove();
export type Ask = { title: string; body?: React.ReactNode; action: string; tone?: "destructive" | "default" };

export function useConfirm(): [React.ReactNode, (ask: Ask) => Promise<boolean>] {
  const [open, setOpen] = useState<(Ask & { resolve: (ok: boolean) => void }) | null>(null);
  const ask = useCallback((a: Ask) => new Promise<boolean>((resolve) => setOpen({ ...a, resolve })), []);
  const close = (ok: boolean) => {
    open?.resolve(ok);
    setOpen(null);
  };
  return [open ? <ConfirmDialog key={open.title} ask={open} onClose={close} /> : null, ask];
}

function ConfirmDialog(props: { ask: Ask; onClose: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    cancel.current?.focus();
  }, []);
  const destructive = (props.ask.tone ?? "destructive") === "destructive";
  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      onCancel={(e) => (e.preventDefault(), props.onClose(false))}
      onClick={(e) => e.target === ref.current && props.onClose(false)}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start gap-3">
          {destructive && (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/15 text-destructive">
              <TriangleAlert className="size-4" />
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id="confirm-title" className="text-base font-semibold leading-6">
              {props.ask.title}
            </h2>
            {props.ask.body && <div className="text-sm leading-snug text-muted-foreground">{props.ask.body}</div>}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="outline" onClick={() => props.onClose(false)}>
            Cancel
          </Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={() => props.onClose(true)}>
            {props.ask.action}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
