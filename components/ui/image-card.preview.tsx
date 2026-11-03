"use client";

import { useState } from "react";
import { RefreshCw, Pencil } from "lucide-react";
import { Button } from "./button";
import { ImageCard, PromptFold } from "./image-card";

const BUILT = "A full-body back view of this same character, standing relaxed. Plain light grey background.";

export default function Preview() {
  const [text, setText] = useState(BUILT);
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {["Front", "Three-quarter"].map((t) => (
        <ImageCard
          key={t}
          media={<div role="img" aria-label={t} className="aspect-[7/9] w-full bg-muted" />}
          title={t}
          meta="v2/3"
          actions={
            <>
              <Button variant="ghost" size="sm"><RefreshCw data-icon="inline-start" />Again</Button>
              <Button variant="ghost" size="sm"><Pencil data-icon="inline-start" />Fix</Button>
            </>
          }
          footer={<PromptFold label={`Prompt for ${t}`} value={text} onChange={setText} onReset={() => setText(BUILT)} changed={text !== BUILT} />}
        />
      ))}
    </ol>
  );
}
