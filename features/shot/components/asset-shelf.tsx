"use client";

import { FadeImage } from "@/components/fade-image";
import { cn } from "@/lib/utils";
import type { SceneAsset } from "@/lib/store";

export type ShelfItem = { id: string; name: string; on: boolean };

// The shelf above the takes rail: this episode's characters, the props the character carries in this
// shot (its sheet's props), and the props standing on the stage, each a thumb that says whether it is
// in the shot. Camera presets stay the Camera chip; takes stay in the rail below.
export function AssetShelf(props: { items: ShelfItem[]; assets: SceneAsset[]; carried: string[]; mainImage: string | null; fileUrl: (f: string) => string }) {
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
    <section aria-label="Shelf" className="nifl-enter flex flex-col gap-2 rounded-lg border p-2">
      <span className="font-mono text-xs text-muted-foreground">Shelf</span>
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-1">
          <span className="text-[11px] text-muted-foreground">{g.label}</span>
          <ul className="flex flex-wrap gap-1.5">
            {g.items.map((x) => {
              const src = picture(x.id);
              return (
                <li key={x.id} title={`${x.name}: ${x.on ? "in the shot" : "out of the shot"}`} className="flex w-14 flex-col items-center gap-0.5">
                  <div className={cn("size-14 overflow-hidden rounded-md border bg-muted", x.on ? "border-primary" : "opacity-50")}>
                    {src ? <FadeImage src={props.fileUrl(src)} alt={x.name} className="size-full object-cover" /> : <span className="flex size-full items-center justify-center text-xs text-muted-foreground">{x.name.slice(0, 1).toUpperCase()}</span>}
                  </div>
                  <span className={cn("w-full truncate text-center text-[10px]", x.on ? "text-foreground" : "text-muted-foreground")}>{x.name}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
