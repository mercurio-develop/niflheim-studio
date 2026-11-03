"use client";

import { useState } from "react";
import { Button } from "./button";
import { Tour } from "./tour";

export default function Preview() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Button data-tour="demo-a" size="sm" variant="outline">Paint key 1</Button>
        <Button data-tour="demo-b" size="sm" variant="outline">Record the move</Button>
      </div>
      <Button size="sm" onClick={() => setOpen(true)}>Show me how</Button>
      {open && (
        <Tour
          onClose={() => setOpen(false)}
          steps={[
            { target: "demo-a", title: "Key 1", body: "Paint the first frame from the stage." },
            { target: "demo-b", title: "The camera move", body: "Record every frame of the move in grey." },
            { target: "missing", title: "Anywhere", body: "A step whose target is not on screen shows here." },
          ]}
        />
      )}
    </div>
  );
}
