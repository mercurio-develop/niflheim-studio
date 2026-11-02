"use client";

import { useState } from "react";
import { FadeImage } from "@/components/fade-image";
import { cn } from "@/lib/utils";
import type { SceneAsset } from "@/lib/store";

export type ShelfItem = { id: string; name: string; on: boolean };

// What a drag carries: a thumb from the shelf (dropped on Who it turns on) or a Who chip (dropped on
// the shelf, or anywhere that takes nothing, it turns off). Only these types: a text field takes none.
export const FROM_SHELF = "application/x-nifl-shelf";
export const FROM_WHO = "application/x-nifl-who";
export const carries = (e: React.DragEvent, type: string) => e.dataTransfer.types.includes(type);

// The shelf above the takes rail: this episode's characters, the props the character carries in this
// shot (its sheet's props), and the props standing on the stage, each a thumb that says whether it is
// in the shot. Camera presets stay the Camera chip; takes stay in the rail below. A click turns a thumb
// in or out; drag it onto Who to turn it on, drag a Who chip back here to turn it off.
export function AssetShelf(props: { items: ShelfItem[]; assets: SceneAsset[]; carried: string[]; mainImage: string | null; fileUrl: (f: string) => string; onCast: (id: string, on: boolean) => void; locked?: boolean }) {
  const [over, setOver] = useState(false);
  const asset = (id: string) => props.assets.find((a) => a.id === id);
  const picture = (id: string) => {
    if (id === "main") return props.mainImage;
    const a = asset(id);
    if (!a) return null;
    return (a.kind === "character" ? (a.cutouts?.front ?? a.image) : (a.views?.front ?? a.image)) ?? null;
  };
  const isCharacter = (id: string) => id === "main" || asset(id)?.kind === "character";
  const groups = [
    { label: "Characters", items: props.items.filter((x) => isCharacter(x.id)) },
    { label: "Their props", items: props.items.filter((x) => !isCharacter(x.id) && props.carried.includes(x.id)) },
    { label: "Stage props", items: props.items.filter((x) => !isCharacter(x.id) && !props.carried.includes(x.id)) },
  ].filter((g) => g.items.length > 0);
  if (!groups.length) return null;

  return (
    <section
      aria-label="Shelf"
      onDragOver={(e) => {
        if (props.locked || !carries(e, FROM_WHO)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData(FROM_WHO);
        if (props.locked || !id) return;
        e.preventDefault();
        props.onCast(id, false);
      }}
      className={cn("nifl-enter flex flex-col gap-2 rounded-lg border p-2", over && "border-primary")}
    >
      <span className="font-mono text-xs text-muted-foreground">Shelf</span>
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-1">
          <span className="text-[11px] text-muted-foreground">{g.label}</span>
          <ul className="flex flex-wrap gap-1.5">
            {g.items.map((x) => {
              const src = picture(x.id);
              return (
                <li key={x.id} className="w-14">
                  <button
                    type="button"
                    draggable={!props.locked}
                    disabled={props.locked}
                    aria-pressed={x.on}
                    title={`${x.name}: ${x.on ? "in the shot (click, or drag its Who chip back here, to take out)" : "out of the shot (click, or drag onto Who, to put in)"}`}
                    onClick={() => props.onCast(x.id, !x.on)}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(FROM_SHELF, x.id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="flex w-full cursor-grab flex-col items-center gap-0.5 disabled:cursor-not-allowed"
                  >
                  <div className={cn("pointer-events-none size-14 overflow-hidden rounded-md border bg-muted", x.on ? "border-primary" : "opacity-50")}>
                    {src ? <FadeImage src={props.fileUrl(src)} alt={x.name} className="size-full object-cover" /> : <span className="flex size-full items-center justify-center text-xs text-muted-foreground">{x.name.slice(0, 1).toUpperCase()}</span>}
                  </div>
                  <span className={cn("w-full truncate text-center text-[10px]", x.on ? "text-foreground" : "text-muted-foreground")}>{x.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
