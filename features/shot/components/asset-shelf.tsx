"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Users, Shirt, Box } from "lucide-react";
import { FadeImage } from "@/components/fade-image";
import { cn } from "@/lib/utils";
import type { SceneAsset } from "@/lib/store";

export type ShelfItem = { id: string; name: string; on: boolean };

// What a drag carries: a thumb from the shelf (dropped on Who it turns on) or a Who chip (dropped on
// the shelf, or anywhere that takes nothing, it turns off). Only these types: a text field takes none.
export const FROM_SHELF = "application/x-nifl-shelf";
export const FROM_WHO = "application/x-nifl-who";
export const carries = (e: React.DragEvent, type: string) => e.dataTransfer.types.includes(type);

// The shelf in the right sidebar: this episode's characters, the props the character carries in this
// shot (its sheet's props), and the props standing on the stage, grouped cleanly with status badges.
export function AssetShelf(props: {
  items: ShelfItem[];
  assets: SceneAsset[];
  carried: string[];
  mainImage: string | null;
  fileUrl: (f: string) => string;
  onCast: (id: string, on: boolean) => void;
  locked?: boolean;
}) {
  const [over, setOver] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const toggleGroup = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const asset = (id: string) => props.assets.find((a) => a.id === id);
  const picture = (id: string) => {
    if (id === "main") return props.mainImage;
    const a = asset(id);
    if (!a) return null;
    return (a.kind === "character" ? (a.cutouts?.front ?? a.image) : (a.views?.front ?? a.image)) ?? null;
  };
  const isCharacter = (id: string) => id === "main" || asset(id)?.kind === "character";

  const groups = [
    {
      id: "characters",
      label: "Cast & Characters",
      icon: Users,
      items: props.items.filter((x) => isCharacter(x.id)),
    },
    {
      id: "carried",
      label: "Character Props",
      icon: Shirt,
      items: props.items.filter((x) => !isCharacter(x.id) && props.carried.includes(x.id)),
    },
    {
      id: "stage",
      label: "Stage Props",
      icon: Box,
      items: props.items.filter((x) => !isCharacter(x.id) && !props.carried.includes(x.id)),
    },
  ];

  const totalInShot = props.items.filter((x) => x.on).length;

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
      className={cn(
        "nifl-enter flex flex-col gap-3 rounded-lg border bg-card/40 p-3 transition-colors",
        over && "border-primary bg-primary/5"
      )}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-xs font-medium text-foreground">Scene Assets</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
            {totalInShot} in shot
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">Click toggle · Drag to Who</span>
      </div>

      {groups.map((g) => {
        const isCollapsed = collapsed[g.id] ?? false;
        const Icon = g.icon;
        const activeCount = g.items.filter((x) => x.on).length;

        return (
          <div key={g.id} className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-background/50 p-2">
            <button
              type="button"
              onClick={() => toggleGroup(g.id)}
              className="flex w-full items-center justify-between text-left text-xs font-medium hover:text-foreground"
            >
              <div className="flex items-center gap-1.5">
                <Icon className="size-3.5 text-muted-foreground" />
                <span>{g.label}</span>
                <span className="text-[10px] text-muted-foreground">({g.items.length})</span>
              </div>
              <div className="flex items-center gap-1.5">
                {activeCount > 0 && (
                  <span className="rounded-full bg-primary/20 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                    {activeCount} in shot
                  </span>
                )}
                {isCollapsed ? <ChevronRight className="size-3.5 text-muted-foreground" /> : <ChevronDown className="size-3.5 text-muted-foreground" />}
              </div>
            </button>

            {!isCollapsed && (
              <div className="pt-1">
                {g.items.length === 0 ? (
                  <p className="py-2 text-center text-xs text-muted-foreground">None in this scene</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {g.items.map((x) => {
                      const src = picture(x.id);
                      return (
                        <li key={x.id} className="w-16">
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
                            className="group flex w-full cursor-grab flex-col items-center gap-1 disabled:cursor-not-allowed"
                          >
                            <div
                              className={cn(
                                "relative size-16 overflow-hidden rounded-md border bg-muted transition-all",
                                x.on
                                  ? "border-primary ring-1 ring-primary/40 shadow-sm"
                                  : "opacity-60 hover:opacity-90"
                              )}
                            >
                              {src ? (
                                <FadeImage src={props.fileUrl(src)} alt={x.name} className="size-full object-cover" />
                              ) : (
                                <span className="flex size-full items-center justify-center text-xs font-semibold text-muted-foreground">
                                  {x.name.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                              {x.on && (
                                <span className="absolute bottom-1 right-1 size-2 rounded-full bg-primary ring-1 ring-background" />
                              )}
                            </div>
                            <span className={cn("w-full truncate text-center text-[10px]", x.on ? "font-medium text-foreground" : "text-muted-foreground")}>
                              {x.name}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
