"use client";

import { useState } from "react";
import { Button } from "./button";
import { useConfirm } from "./confirm-dialog";

export default function Preview() {
  const [dialog, ask] = useConfirm();
  const [said, setSaid] = useState("");
  return (
    <div className="flex items-center gap-3">
      {dialog}
      <Button variant="destructive" onClick={async () => setSaid((await ask({ title: "Remove Shot 2?", body: "The shot and all its takes leave the list and the film. This can't be undone.", action: "Remove shot" })) ? "removed" : "kept")}>
        Remove
      </Button>
      <span className="text-sm text-muted-foreground">{said}</span>
    </div>
  );
}
