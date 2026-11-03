"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { More } from "@/components/section";
import { setVoice } from "../actions/character";

// How this character acts and sounds, once; every take's audio follows it. Folded (More): most
// characters leave it alone; the summary says what is set.
export function VoiceFields({ projectId, cid, manner, voice }: { projectId: string; cid: string; manner: string; voice: string }) {
  const [m, setM] = useState(manner);
  const [v, setV] = useState(voice);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const changed = m.trim() !== manner || v.trim() !== voice;

  const set = [manner, voice].filter(Boolean).join(" · ");
  return (
    <More label="Manner and voice" summary={set || "how they act and sound, for the takes' audio"}>
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(() => setVoice(projectId, cid, m, v).catch((err: Error) => setError(err.message)));
      }}
    >
      <p className="text-sm text-muted-foreground">Set once; every take&apos;s audio follows it.</p>
      <Input aria-label="Manner" value={m} onChange={(e) => setM(e.target.value)} placeholder="Dry and weary, speaks slowly" maxLength={300} disabled={pending} />
      <Input aria-label="Voice" value={v} onChange={(e) => setV(e.target.value)} placeholder="Low, gravelly, an older man" maxLength={300} disabled={pending} />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || !changed}>
          Save
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </form>
    </More>
  );
}
