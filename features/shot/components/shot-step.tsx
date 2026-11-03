"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Box, Clapperboard, Crosshair, Dices, Download, Link2, Lock, LockOpen, Play, Plus, Trash2, Video, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FadeImage } from "@/components/fade-image";
import { LoadingDots } from "@/components/loading-dots";
import { JobPoller } from "@/features/wizard/components/job-poller";
import type { Job, Join, Keyframes, Shot, ShotKind, TakeSetup } from "@/lib/store";
import { goodTake } from "@/lib/score";
import { paintKeys, rerollKey } from "../actions/keyframes";
import { importClay } from "../actions/layout";
import { stopContinuing } from "../actions/continuity";
import { addExpression, cancelShot, chainSegments, deleteTake, pickTake, oneShot as oneShotAction, removeExpression, saveBeats, saveLine, inShotNames, setInShot, setShotKind } from "../actions/shot";
import { clayFrameMax, shootMissing } from "../state";
import { shotCapturer, useCanCapture } from "./shot-keyframes";
import { drawShotSheet, paintedFaces } from "../actions/sheet";
import { chip } from "@/features/scene/components/chip";
import { ShotList, type ShotListRow } from "./shot-list";
import { ShotChain, useChain } from "./shot-chain";
import { ShotRow, type Says } from "./shot-row";
import { changes } from "../setup";
import { lockTakeCamera, unlockCamera } from "../actions/camera-lock";
import { PickThumb, ShotFrameContext, type CameraBridge } from "./shot-camera";
import type { Detail } from "./composer";
import { ModelPrompt } from "./model-prompt";
import { TakeSteps } from "./take-steps";
import type { TakeStep } from "../take-steps";
import { cn } from "@/lib/utils";
import type { PromptParts } from "../ingredients";
import { MakeAll } from "@/features/reel/components/make-all";
import { GUIDES, guideOf, PendingTake, TakesRail } from "./takes-rail";
import { restoreTake } from "../actions/shots";
import { centreCharacter } from "@/features/scene/actions/scene";
import { AssetShelf } from "./asset-shelf";
import { paneProps, ShotTabs, type ShotPane } from "./shot-tabs";

// Actions that only use what is in the keyframes: a prop the keys do not show makes LTX conjure it
// mid-take (04_shot ACCEPT proof 6). Props go into the keyframes through @ in What happens.
// What guides a shot's takes, one or the other (decision 0014): the camera's keyframes for a shot
// about the move, the character's sheet for a shot about them.
const KINDS: { id: ShotKind; label: string; line: string }[] = [
  { id: "camera", label: "Camera move", line: "The takes follow the camera move, frame by frame, from the first frame: for push-ins, arcs and walks through the set." },
  { id: "character", label: "Character", line: "The takes hold the character's face, clothes and things to their sheet, 5 s, from the sheet alone unless you start from the first frame: for close-ups and acting." },
];
// What a shot can put in its own sheet: the character's painted expressions and poses, and the
// scene's assets that have pictures.
export type SheetChoices = { expressions: { id: string; label: string }[]; poses: { id: string; label: string }[]; props: { id: string; label: string }[] };
const EXPRESSIONS = ["calm", "smiling", "curious", "worried", "frightened", "angry", "sad", "determined"];

// Step 03: set the shot's camera and walk (decision 0011), make the keyframes, say what the character does; LTX-2.5 shoots the shot's camera move, guided by its
// keyframes. Each take is kept; pick the one the sequence uses, or download it.
export function ShotStep(props: { projectId: string; keyframes: Keyframes | null; ready: boolean; seconds: number; shot: Shot | null; job?: Job; keysRunning: boolean; cameraPanel: React.ReactNode; keyPanel: React.ReactNode; shots: ShotListRow[]; joins: Join[]; status: React.ReactNode; suggested: ShotKind; sheet: string | null; choices: SheetChoices; faceRef: string | null; move: string; inShot: { id: string; name: string; on: boolean }[]; subject: string | null; expressions: string[]; steps: TakeStep[] }) {
  const [beats, setBeats] = useState<{ start: string; then: string; end: string }>({ start: props.shot?.beats?.start ?? props.shot?.action ?? "", then: props.shot?.beats?.then ?? "", end: props.shot?.beats?.end ?? "" });
  // The shot's one fold, Optional details (shot-row.tsx): closed, the composer's five controls; open, the
  // later beats, the chain, the guide, the frames, the sheet by hand, and with them the camera's More,
  // Fly, moments, Shoot the pair, the prompt, Same seed and Lock camera. Open from the start when the
  // shot already has later beats.
  const [advanced, setAdvanced] = useState(!!(beats.then || beats.end));
  const [pane, setPane] = useState<ShotPane>("stage");
  // Saved a moment after typing: the keyframes paint the later beats, so they must be on the shot first.
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) return void (typed.current = true);
    if (beats.start.trim().length < 3) return;
    const t = setTimeout(() => void saveBeats(props.projectId, beats).catch(() => {}), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beats.start, beats.then, beats.end]);
  // The line one of them says, saved the same way (an empty one clears it).
  // A line that comes or goes changes the suggested guide (state.ts suggestedKind): the page reads it again.
  const router = useRouter();
  const [says, setSays] = useState<Says>({ who: props.shot?.line?.who ?? "", text: props.shot?.line?.text ?? "" });
  const typedSays = useRef(false);
  const spoken = useRef(!!says.text.trim());
  useEffect(() => {
    if (!typedSays.current) return void (typedSays.current = true);
    const t = setTimeout(
      () =>
        void saveLine(props.projectId, says).then(() => {
          if (spoken.current !== !!says.text.trim()) router.refresh();
          spoken.current = !!says.text.trim();
        }, () => {}),
      600,
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [says.who, says.text]);
  const kind = props.shot?.kind ?? props.suggested;
  // The guide follows the shot (its size, its line, a walk) with no question first: a shot whose
  // guide is the one suggested before takes the new suggestion; one set otherwise under Guide keeps it.
  const suggestedWas = useRef(props.suggested);
  useEffect(() => {
    const was = suggestedWas.current;
    suggestedWas.current = props.suggested;
    if (was !== props.suggested && props.shot?.kind === was) void setShotKind(props.projectId, props.suggested).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.suggested]);
  const [expression, setExpression] = useState(props.shot?.expression ?? "");
  const [fromKey, setFromKey] = useState(true);
  // A camera take with the clay clip can also end on the painted last key (decision 0017).
  const [endOnKey, setEndOnKey] = useState(false);
  const [edits, setEdits] = useState<PromptParts>({}); // What the model is told, edited for the next take only
  const own = props.shot?.sheet;
  const [pick, setPick] = useState<{ expression?: string; pose?: string; props: string[] }>({ expression: own?.expression, pose: own?.pose, props: own?.props ?? [] });
  const toggleProp = (id: string) => setPick((x) => ({ ...x, props: x.props.includes(id) ? x.props.filter((p) => p !== id) : x.props.length < 2 ? [...x.props, id] : x.props }));
  const character = kind === "character";
  // Who and what is in the shot, shown at once and saved behind (the keys follow it, so it waits while they paint).
  const savedOff = props.inShot.filter((x) => !x.on).map((x) => x.id).join(",");
  const [shown, setShown] = useState({ off: savedOff, subject: props.subject });
  const [synced, setSynced] = useState({ off: savedOff, subject: props.subject });
  if (synced.off !== savedOff || synced.subject !== props.subject) {
    setSynced({ off: savedOff, subject: props.subject });
    setShown({ off: savedOff, subject: props.subject });
  }
  const off = shown.off ? shown.off.split(",") : [];
  // Named as the roster names them (a cast member's name, the character's once renamed).
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    inShotNames(props.projectId).then(setNames, () => {});
  }, [props.projectId, savedOff]);
  const inShot = props.inShot.map((x) => ({ ...x, name: names[x.id] ?? x.name, on: !off.includes(x.id) }));
  const mainOn = !off.includes("main");
  const subject = mainOn ? null : (inShot.find((x) => x.on && x.id === shown.subject) ?? inShot.find((x) => x.on && x.id !== "main"))?.id ?? null;
  const setInShotAction = (id: string, on: boolean, star = false) => {
    const next = { off: (on ? off.filter((x) => x !== id) : [...off, id]).join(","), subject: star ? id : shown.subject };
    setShown(next);
    run(() => setInShot(props.projectId, { off: next.off ? next.off.split(",") : [], subject: next.subject ?? undefined }));
  };
  const [newExpression, setNewExpression] = useState("");
  const addNew = () => {
    const e = newExpression.trim();
    if (e.length < 2) return;
    setExpression(e);
    setNewExpression("");
    run(() => addExpression(props.projectId, e));
  };
  // Generate: whatever is stale is drawn in the browser (keys, then the clay clip for a Camera move),
  // then the server paints them and shoots `tries` takes, every one kept.
  const [phase, setPhase] = useState<string | null>(null);
  const [count, setCount] = useState(2);
  const [keysFirst, setKeysFirst] = useState(false);
  // use: what a take was made from (Recreate, Try again), shot instead of what is set now.
  const shoot = async (tries: number, seed?: number, draft = false, use?: { beats: { start: string; then?: string; end?: string }; expression?: string }) => {
      const c = shotCapturer();
      const form = new FormData();
      try {
        if ((!character || fromKey) && !props.ready && !c?.keysCurrent) {
          if (!c) throw new Error("Build the scene first: a stage, the character standing in it and a camera move.");
          setPhase("Drawing the frames");
          (await c.capture("keys")).forEach((b, i) => form.set(`key${i}`, new File([b], `key${i}.jpg`, { type: "image/jpeg" })));
        }
        if (!character && c && !c.clayCurrent) {
          setPhase("Drawing the camera guide");
          const frames = await c.capture("clay");
          const max = clayFrameMax(frames.length);
          if (frames.some((b) => b.size >= max)) throw new Error("A camera guide frame came out too big to send; shorten the move.");
          frames.forEach((b, i) => form.set(`f${i}`, new File([b], `${i}.jpg`, { type: "image/jpeg" })));
        }
        setPhase("Sending");
        await oneShotAction(props.projectId, form, { beats: use?.beats ?? beats, tries, expression: use ? use.expression : expression || undefined, fromKey: character && fromKey, toKey: !character && endOnKey, seed, parts: edits, keysOnly: !draft && keysFirst && needsKeys && !props.ready, draft });
        setEdits({});
      } finally {
        setPhase(null);
      }
  };
  const generate = (tries: number, seed?: number, draft = false) => run(() => shoot(tries, seed, draft));
  // One step of How do you want to make the take: Key 1 (the keys drawn from the stage) or the camera
  // move (the clay clip), drawn again in the browser even when current, painted or joined on the
  // server, and nothing shot (keysOnly).
  const makePart = (what: "keys" | "clay", fresh = false) =>
    run(async () => {
      // Fresh: the shot stops starting on the shot before's last frame, so Key 1 is painted from the stage.
      if (fresh) await stopContinuing(props.projectId);
      const c = shotCapturer();
      if (!c) throw new Error("Build the scene first: a stage, the character standing in it and a camera move.");
      const form = new FormData();
      try {
        setPhase(what === "keys" ? "Drawing Key 1 from the stage" : "Drawing the camera move");
        const blobs = await c.capture(what);
        if (what === "clay" && blobs.some((b) => b.size >= clayFrameMax(blobs.length))) throw new Error("A camera guide frame came out too big to send; shorten the move.");
        blobs.forEach((b, i) => form.set(what === "keys" ? `key${i}` : `f${i}`, new File([b], what === "keys" ? `key${i}.jpg` : `${i}.jpg`, { type: "image/jpeg" })));
        setPhase("Sending");
        await oneShotAction(props.projectId, form, { beats, tries: 1, expression: expression || undefined, fromKey: character && fromKey, toKey: !character && endOnKey, parts: edits, keysOnly: true });
      } finally {
        setPhase(null);
      }
    });
  const paintEnd = () => run(() => paintKeys(props.projectId, [Math.max(1, (props.keyframes?.raw.length ?? 2) - 1)]));
  const chooseKind = (k: ShotKind) => {
    setGuideTab(k === "character" ? "character" : "camera");
    run(() => setShotKind(props.projectId, k));
  };
  // Recreate (its seed) and Try again (a new one): the shot is set back to what take i was made from, then shot.
  const again = (i: number, seed?: number) =>
    run(async () => {
      const use = await restoreTake(props.projectId, i);
      setBeats({ start: use.beats.start, then: use.beats.then ?? "", end: use.beats.end ?? "" });
      setExpression(use.expression ?? "");
      setEdits({});
      await shoot(1, seed, false, use);
    });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const running = props.job?.status === "running";
  const busy = pending || running;
  // Settings hold while the keys paint (they are painted from them); while a take shoots they are free.
  const locked = pending || props.keysRunning;
  const file = (f: string) => `/api/files/${props.projectId}/${f}`;
  const takes = props.shot?.takes ?? [];
  const run = (fn: () => Promise<unknown>) => start(() => fn().then(() => setError(null), (e: Error) => setError(e.message)));
  const seconds = character ? 5 : props.seconds;
  const expected = Math.round(25 + seconds * 18);
  // Out-of-date keys are drawn and painted by Generate itself; a sheet take needs a sheet.
  const needsKeys = !character || fromKey;
  const canDraw = useCanCapture();
  // What the keys hold Shoot back for (key-strip.tsx: a painted key that shows someone who is off).
  const [keyBlock, setKeyBlock] = useState<string | null>(null);
  const missing = shootMissing({ kind, fromKey, keysReady: props.ready, canDraw, action: beats.start, sheet: !!props.sheet, anyoneIn: inShot.some((x) => x.on) }) ?? (needsKeys ? keyBlock : null);
  const canGenerate = !busy && !props.keysRunning && !missing;
  const last = takes.at(-1);
  // What the centre plays: the take that was chosen (never the newest), else key 1 still.
  const chosenTake = props.shot?.picked !== undefined ? takes[props.shot.picked] : undefined;
  const activeKey1 = props.shots.find((s) => s.active)?.key1 ?? null;
  const [centerMode, setCenterMode] = useState<"edit" | "play">(chosenTake ? "play" : "edit");
  const [rightTab, setRightTab] = useState<"takes" | "assets">("takes");
  // The tab follows the shot's kind when it changes (from the server or Optional details), as Section does.
  const [guideTab, setGuideTab] = useState<"character" | "camera">(kind === "character" ? "character" : "camera");
  const [tabKind, setTabKind] = useState(kind);
  if (kind !== tabKind) {
    setTabKind(kind);
    setGuideTab(kind === "character" ? "character" : "camera");
  }
  const lastTakesLen = useRef(takes.length);
  useEffect(() => {
    if (takes.length > lastTakesLen.current) {
      setCenterMode("play");
    }
    lastTakesLen.current = takes.length;
  }, [takes.length]);

  const player = useRef<HTMLVideoElement>(null);
  const replay = (id: string) => {
    setCenterMode("play");
    setTimeout(() => {
      const v = player.current;
      if (!v || !props.shots.find((s) => s.id === id)?.active) return;
      v.currentTime = 0;
      v.play().catch(() => {});
    }, 60);
  };
  const now: TakeSetup = { in: inShot.filter((x) => x.on).map((x) => x.name), subject: inShot.find((x) => x.id === subject)?.name, expression: expression || undefined, beats: { start: beats.start, then: beats.then || undefined, end: beats.end || undefined }, kind, move: props.move, seconds: Math.round(props.seconds * 10) / 10 };
  // What a running take's card shows behind it: the sheet a sheet-only take is shot from, else key 1.
  const startsFrom = (character && !fromKey ? (own?.drawn ?? props.sheet) : props.keyframes?.keys[0]) || null;
  const pendingChanges = last?.setup ? changes(last.setup, now) : [];
  const shotNo = props.shots.findIndex((s) => s.active) + 1;
  // Start -> End chaining in this shot: its keys A -> B (-> C -> D) shot as A_B, B_C, C_D, each
  // starting on the last frame of the one before, stitched into one take (chainSegments).
  // The key slots: a joint not painted yet shows its capture and is painted when the chain is shot.
  const chainKeys = props.ready ? props.keyframes!.raw.map((_, i) => i).slice(0, 8) : [];
  const [chainLen, setChainLen] = useState(2);
  const chain = chainKeys.slice(0, Math.min(chainLen, chainKeys.length));
  const letter = (i: number) => String.fromCharCode(65 + i);
  const segmentNames = chain.slice(1).map((_, i) => `${letter(i)}_${letter(i + 1)}`);
  const canChain = character && !!props.sheet && chain.length >= 2 && canGenerate;
  const shootChain = () => run(() => chainSegments(props.projectId, { keys: chain, beats: [beats], expression: expression || undefined }));
  // The painted expressions, with their pictures: picking one is the shot's expression by its label,
  // so the take's sheet and Key 1's face take that cell (face.ts expressionCell).
  const [painted, setPainted] = useState<{ id: string; label: string; image: string }[]>([]);
  useEffect(() => {
    paintedFaces(props.projectId).then(setPainted, () => setPainted([]));
  }, [props.projectId, props.sheet, props.choices.expressions.length]);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const words = [...EXPRESSIONS, ...props.expressions.filter((e) => !EXPRESSIONS.includes(e))].filter((e) => !painted.some((c) => same(c.label, e)));
  const face = (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-xs text-muted-foreground">Face{painted.length ? "" : ": paint expressions on the character's sheet to pick them here"}</span>
      <fieldset disabled={locked} className="flex flex-wrap items-start gap-1.5" aria-label="Face">
        {painted.map((c) => (
          <PickThumb key={c.id} label={c.label} src={file(c.image)} on={same(expression, c.label)} onPick={() => setExpression(same(expression, c.label) ? "" : c.label)} title={`${c.label}: the sheet and Key 1's face take this painted expression`} />
        ))}
        <div className="flex min-w-0 flex-col gap-1.5">
          <select aria-label="Face in words" value={words.includes(expression) ? expression : ""} onChange={(e) => setExpression(e.target.value)} title="Said in the take's words only: it has no painted face" className="h-8 rounded-md border bg-background px-2 text-xs">
            <option value="">{painted.length ? "Or in words…" : "In words…"}</option>
            {words.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
          {advanced && (
          <div className="flex flex-wrap items-center gap-2">
            {props.expressions.filter((e) => !EXPRESSIONS.includes(e)).map((e) => (
              <span key={e} className="inline-flex items-center text-xs text-muted-foreground">
                {e}
                <button type="button" aria-label={`Remove ${e}`} onClick={() => run(() => removeExpression(props.projectId, e))} className="px-1 hover:text-foreground">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <Input aria-label="A new expression in your own words" value={newExpression} maxLength={60} placeholder="your own words: a nervous half-smile" onChange={(e) => setNewExpression(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addNew())} className="h-7 text-xs sm:max-w-xs" />
            <Button type="button" size="sm" variant="outline" disabled={newExpression.trim().length < 2} onClick={addNew}>
              <Plus data-icon="inline-start" />
              Add
            </Button>
          </div>
          )}
        </div>
      </fieldset>
    </div>
  );

  // What the picture hands the composer: the shot's assets for @ and its camera presets.
  const [camera, setCamera] = useState<CameraBridge | null>(null);
  const cost = `~${Math.round((expected * count) / 60)} min · ${Math.round(seconds * 10) / 10} s each with sound`;
  // The picture and the Frames panel read the same fold and the one Shot button (with its take count).
  const frameValue = {
    beats,
    advanced,
    onAdvanced: setAdvanced,
    setBeat: (id: "start" | "then" | "end", v: string) => setBeats((b) => ({ ...b, [id]: v })),
    shot: { label: phase ?? (running ? "Making…" : keysFirst && needsKeys && !props.ready ? "Paint frames" : "Shot"), busy: (pending && !running) || !!phase, disabled: !canGenerate, missing, title: missing ?? `Draws and paints what is out of date (the frames, the camera guide), then makes the takes: ${cost}`, onShot: () => generate(count), onDraft: () => generate(1, undefined, true), draftTitle: `One quick take at half size and about half the frames, to check the move before the full render; Shot full on its card reruns it at 768x448 with the same seed`, count, onCount: setCount, cost },
    onCamera: setCamera,
    onBlock: setKeyBlock,
  };

  // Optional details (shot-row.tsx): what most shots leave alone, one part open at a time. Selected:
  // set away from what a new shot has; Reset puts them back.
  const kindChosen = !!props.shot?.kind && props.shot.kind !== props.suggested;
  const details: Detail[] = [
    {
      id: "beats",
      label: "Beats",
      hint: "as the camera moves, and by the end",
      selected: !!(beats.then.trim() || beats.end.trim()),
      body: (
        <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-center">
          <span className="text-xs text-muted-foreground">As the camera moves</span>
          <Input aria-label="As the camera moves" value={beats.then} disabled={locked} onChange={(e) => setBeats((b) => ({ ...b, then: e.target.value }))} placeholder="turns their head toward the camera" maxLength={300} />
          <span className="text-xs text-muted-foreground">By the end</span>
          <Input aria-label="By the end" value={beats.end} disabled={locked} onChange={(e) => setBeats((b) => ({ ...b, end: e.target.value }))} placeholder="narrows their eyes, shoulders tense" maxLength={300} />
        </div>
      ),
    },
    {
      id: "chain",
      label: "Chain",
      hint: "keys A → B → C shot as one take",
      selected: chainLen > 2,
      body:
        character && props.sheet && chainKeys.length >= 2 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Chain the keys">
            <span className="mr-1 text-xs text-muted-foreground">Chain</span>
            {chain.map((k, i) => (
              <span key={k} className="flex items-center gap-1.5">
                {i > 0 && <span className="text-xs text-muted-foreground">→</span>}
                <span className="relative" title={props.keyframes!.keys[k] ? undefined : "Not painted yet: painted when the chain is shot"}>
                  <FadeImage src={file(props.keyframes!.keys[k] ?? props.keyframes!.raw[k])} alt={`Key ${i + 1}`} className={cn("h-8 w-14 rounded-sm border object-cover", !props.keyframes!.keys[k] && "opacity-50")} />
                  <span className="absolute top-0 left-0 rounded-br-sm bg-background/80 px-1 font-mono text-[10px]">{letter(i)}</span>
                </span>
              </span>
            ))}
            {chain.length < chainKeys.length && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setChainLen(chain.length + 1)} title={`Add key ${chain.length + 1}: one more segment that starts where ${segmentNames.at(-1)} ends`}>
                <Plus data-icon="inline-start" />
                Chain next {letter(chain.length - 1)} → {letter(chain.length)}
              </Button>
            )}
            {chain.length > 2 && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label="Drop the last key" onClick={() => setChainLen(chain.length - 1)}>
                <X className="size-3.5" />
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={!canChain} onClick={shootChain} title="Each segment holds its start and end key beside the sheet; the next one starts on its last frame, and the repeated frame is trimmed where they join">
              <Link2 data-icon="inline-start" />
              Shot {segmentNames.join(", ")}
            </Button>
            <span className="w-full font-mono text-[11px] text-muted-foreground">
              ~{Math.round((expected * segmentNames.length) / 60)} min · one take of {segmentNames.length * 5} s, A_B + B_C… joined with no pop
            </span>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">A Character shot with a sheet and two painted keys or more chains them: A_B, B_C, each starting on the last frame of the one before.</p>
        ),
    },
    {
      id: "guide",
      label: "Guide",
      hint: `${KINDS.find((x) => x.id === kind)!.label}${character && !fromKey ? ", sheet only" : ""}${kindChosen ? ", by hand" : ", from the shot"}`,
      selected: kindChosen || (character && !fromKey),
      body: (
        <div className="flex flex-col gap-2 text-xs" role="group" aria-label="What guides the takes">
        <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="What guides the takes">
          <span className="mr-1 text-muted-foreground">Guided by</span>
          {KINDS.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={kind === x.id} disabled={busy} onClick={() => run(() => setShotKind(props.projectId, x.id))} className={chip(kind === x.id)}>
              {x.label}
              {props.suggested === x.id ? " · from the shot" : ""}
            </button>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          {kindChosen ? (
            <>
              Set by hand: the shot suggests {KINDS.find((x) => x.id === props.suggested)!.label}, and changing its size or line no longer moves the guide.
              <button type="button" disabled={busy} onClick={() => run(() => setShotKind(props.projectId, props.suggested))} className={chip(false)}>
                Follow the shot
              </button>
            </>
          ) : (
            "Following the shot: a walk through the set follows the keyframes, a spoken line or a Mid, Close-up or Over-the-shoulder size holds the sheet. Pick the other one to set it by hand."
          )}
        </p>
        <p className="text-muted-foreground">One guide per take, never mixed: each take says which one it used.</p>
        {character && props.sheet && (
          <label className="flex items-center gap-2 text-muted-foreground">
            <input type="checkbox" checked={fromKey} onChange={(e) => setFromKey(e.target.checked)} className="accent-primary" />
            Start from the first frame (only when it shows this same character; otherwise its face wins)
          </label>
        )}
        </div>
      ),
    },
    {
      id: "frames",
      label: "Frames",
      hint: "stop after the frames to check them",
      selected: keysFirst,
      body: (
        <div className="flex flex-col gap-2 text-xs">
        {needsKeys && (
          <label className="flex items-center gap-2 text-muted-foreground">
            <input type="checkbox" checked={keysFirst} disabled={busy} onChange={(e) => setKeysFirst(e.target.checked)} className="accent-primary" />
            Stop after the frames so I can check them (fix one in Frames, then Shot makes the takes)
          </label>
        )}
          {!needsKeys && <p className="text-muted-foreground">This shot is made from the sheet alone: no frames to check.</p>}
          <p className="text-muted-foreground">The camera&apos;s More, Fly and moments are on the picture while Optional details is open.</p>
        </div>
      ),
    },
    {
      id: "sheet",
      label: "Draw sheet",
      hint: "this shot's sheet by hand",
      selected: !!(pick.expression || pick.pose || pick.props.length),
      body: (
        <div className="flex flex-col gap-2 text-xs">
        {character && props.sheet && (props.choices.expressions.length > 0 || props.choices.poses.length > 0 || props.choices.props.length > 0) && (
          <div className="flex flex-col gap-1.5" role="group" aria-label="Draw this shot's sheet by hand">
            <span className="text-muted-foreground">Draw this shot&apos;s sheet by hand (the next take draws it again when its pose, face or @handles differ)</span>
            {[
              { label: "Face", items: props.choices.expressions, on: (id: string) => pick.expression === id, set: (id: string) => setPick((x) => ({ ...x, expression: x.expression === id ? undefined : id })) },
              { label: "Pose", items: props.choices.poses, on: (id: string) => pick.pose === id, set: (id: string) => setPick((x) => ({ ...x, pose: x.pose === id ? undefined : id })) },
              { label: "Props", items: props.choices.props, on: (id: string) => pick.props.includes(id), set: toggleProp },
            ]
              .filter((g) => g.items.length)
              .map((g) => (
                <div key={g.label} className="flex flex-wrap items-center gap-1.5">
                  <span className="w-12 text-muted-foreground">{g.label}</span>
                  {g.items.map((x) => (
                    <button key={x.id} type="button" aria-pressed={g.on(x.id)} onClick={() => g.set(x.id)} className={chip(g.on(x.id))}>
                      {x.label}
                    </button>
                  ))}
                </div>
              ))}
            <Button type="button" size="sm" variant="outline" className="self-start" disabled={busy} onClick={() => run(() => drawShotSheet(props.projectId, pick))}>
              Draw this shot&apos;s sheet
            </Button>
          </div>
        )}
          {!(character && props.sheet) && <p className="text-muted-foreground">A Character shot with a sheet draws its own sheet here.</p>}
        </div>
      ),
    },
  ];
  const resetDetails = () => {
    setBeats((b) => ({ ...b, then: "", end: "" }));
    setChainLen(2);
    setFromKey(true);
    setKeysFirst(false);
    setPick({ props: [] });
    if (kindChosen) run(() => setShotKind(props.projectId, props.suggested));
  };

  const chainView = useChain();
  // The composer, docked directly under the stage (shot-camera.tsx renders it under the viewer).
  const composer = <ShotRow projectId={props.projectId} move={props.move} seconds={props.seconds} sayFor={seconds} locked={locked || running} cast={inShot} subject={subject} onCast={setInShotAction} start={beats.start} onStart={(v) => setBeats((b) => ({ ...b, start: v }))} says={says} onSays={setSays} camera={camera} fileUrl={file} face={face} details={details} guide={`${character ? `the character's sheet${fromKey ? ", with key 1 when the face matches" : ""}` : "the keyframes"}${kindChosen ? ", set by hand" : ""}`} detailsOpen={advanced} onDetailsOpen={setAdvanced} onReset={resetDetails} />;
  // The one Shoot line under the composer: how many takes, what guides them, and Shoot with Draft beside it.
  const shootBar = (
    <div data-tour="shoot-bar" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs" role="group" aria-label="Shot">
      <div className="flex items-center gap-1.5" role="radiogroup" aria-label="How many takes" title={cost}>
        <span className="mr-1 text-muted-foreground">Takes</span>
        {[1, 2, 3, 4].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={count === n} disabled={frameValue.shot.busy} onClick={() => setCount(n)} className={chip(count === n)}>
            {n}
          </button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={frameValue.shot.disabled} onClick={frameValue.shot.onDraft} title={frameValue.shot.draftTitle}>
          Draft
        </Button>
        <Button size="sm" disabled={frameValue.shot.disabled} onClick={frameValue.shot.onShot} title={frameValue.shot.title}>
          {frameValue.shot.busy ? <LoadingDots /> : <Clapperboard data-icon="inline-start" />}
          {frameValue.shot.label}
        </Button>
      </div>
    </div>
  );

  // The shelf's split: the character's own props (made from its sheet's items, or put on this shot's
  // sheet) under them; the rest of the objects standing on the stage under stage props.
  const carried = [...new Set([...pick.props, ...(camera?.assets ?? []).filter((a) => a.kind !== "character" && a.from === "character").map((a) => a.id)])];

  return (
    <>
      <JobPoller running={running || props.keysRunning} />
      {chainView && (
        <div className="px-4 pt-6">
          <ShotChain projectId={props.projectId} locked={running || props.keysRunning} version={`${props.shots.map((s) => `${s.id}${s.state}${s.key1}${s.chosen}${s.line}`).join(",")}|${takes.length}`} />
        </div>
      )}
      <ShotTabs pane={pane} onPane={setPane} counts={{ shots: props.shots.length, takes: takes.length }} />
      {/* Three panes: the shots on the left, the stage in the centre, the takes on the right. Both rails stay put and scroll on their own,
          between the sticky header (49 px: top-4 left their top under it) and the footer and next bar (100 px). */}
      <div className="grid flex-1 items-start gap-6 px-4 py-6 lg:grid-cols-[18rem_minmax(0,1fr)_22rem] xl:grid-cols-[20rem_minmax(0,1fr)_24rem] xl:gap-8 xl:px-6">
        <aside aria-label="Shots" {...paneProps("shots", pane, "nifl-enter flex min-w-0 flex-col gap-3 lg:sticky lg:top-[4.25rem] lg:max-h-[calc(100dvh-11.5rem)] lg:overflow-y-auto")}>
          <span className="font-mono text-xs text-muted-foreground">Shots · {props.shots.length}</span>
          <ShotList projectId={props.projectId} shots={props.shots} joins={props.joins} locked={running} hasTake={takes.length > 0} empty={props.shots.length === 1 && !props.shot?.action && !takes.length && !props.shot?.line} version={`${props.move}|${inShot.filter((x) => x.on).map((x) => x.id)}|${says.who}`} onPlay={replay} />
          <MakeAll projectId={props.projectId} busy={running || props.keysRunning} />
        </aside>
        <section aria-label="Stage" {...paneProps("stage", pane, "flex min-w-0 flex-col gap-6")}>
        <div className="nifl-enter flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-xs text-muted-foreground">Shot {shotNo} of {props.shots.length}</span>
            <h1 className="text-2xl font-semibold tracking-tight">{props.shots.find((s) => s.active)?.name ?? "Say what happens"}</h1>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <TakeSteps
            projectId={props.projectId}
            steps={props.steps}
            kind={kind}
            onKind={chooseKind}
            fromKey={fromKey}
            endOnKey={endOnKey}
            keyframes={props.keyframes}
            busy={busy || !!phase}
            phase={phase}
            count={count}
            onPaintKey={() => (props.keyframes?.source === "upload" ? run(() => rerollKey(props.projectId, 0)) : makePart("keys"))}
            onImportMove={(video, key1) => {
              const form = new FormData();
              form.set("video", video);
              if (key1) form.set("key1", key1);
              run(() => importClay(props.projectId, form));
            }}
            onPaintFresh={() => makePart("keys", true)}
            onPaintEnd={paintEnd}
            onRecordMove={() => makePart("clay")}
            onShoot={() => generate(count)}
            onView={(v) => (v === "stage" ? setCenterMode("edit") : (setRightTab("takes"), setPane("takes")))}
          />
          {/* Right above the picture it switches, not up by the title past the steps. */}
              <div className="flex items-center gap-1 self-start rounded-full border bg-card/60 p-1 text-xs" role="tablist" aria-label="Viewer Mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={centerMode === "edit"}
                  onClick={() => setCenterMode("edit")}
                  className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors", centerMode === "edit" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  <Video className="size-3.5" />
                  <span>Direct 3D</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={centerMode === "play"}
                  onClick={() => setCenterMode("play")}
                  disabled={!chosenTake && !last && !activeKey1}
                  className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors", centerMode === "play" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground disabled:opacity-40")}
                >
                  <Play className="size-3.5" />
                  <span>Watch Take{chosenTake ? " ★" : ""}</span>
                </button>
              </div>
          {centerMode === "play" ? (
            <div className="flex flex-col gap-4">
              {chosenTake ? (
                <video key={chosenTake.video} ref={player} src={file(chosenTake.video)} aria-label={`Shot ${shotNo}, the chosen take`} controls loop playsInline preload="auto" className="aspect-[768/448] w-full rounded-md border bg-black object-contain" />
              ) : last ? (
                <video key={last.video} ref={player} src={file(last.video)} aria-label={`Shot ${shotNo}, latest take`} controls loop playsInline preload="auto" className="aspect-[768/448] w-full rounded-md border bg-black object-contain" />
              ) : (
                activeKey1 && (
                  <figure className="flex flex-col gap-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={file(activeKey1)} alt={`Shot ${shotNo}, key 1`} className="aspect-[768/448] w-full rounded-md border bg-black object-contain" />
                    <figcaption className="text-xs text-muted-foreground">Key 1: no take chosen yet.</figcaption>
                  </figure>
                )
              )}
              <div className="flex flex-col gap-2 rounded-lg border bg-card/40 p-3">
                {composer}
                {shootBar}
              </div>
            </div>
          ) : (
            <ShotFrameContext.Provider value={{ ...frameValue, locked, composer: <>{composer}{shootBar}</> }}>{props.cameraPanel}</ShotFrameContext.Provider>
          )}
          {/* Narrow, the picture's bar clips Shoot's Missing line: said again under it. */}
          {missing && !busy && <p role="status" className="-mt-2 text-xs text-muted-foreground sm:hidden">{missing}</p>}
          <div className="flex flex-col gap-3">
            {/* The keys panel holds the stage capturer Paint key 1 draws from: kept mounted under the
                character tab, at no height (not display: none, or the off-screen capture canvas has no
                size). Unmounted, Paint key 1 in Character direction said "Build the scene first". */}
            {guideTab === "character" && (
              <div aria-hidden inert className="h-0 overflow-hidden">
                <ShotFrameContext.Provider value={frameValue}>{props.keyPanel}</ShotFrameContext.Provider>
              </div>
            )}
            {guideTab === "character" ? (
              <div className="flex flex-col gap-4 rounded-lg border bg-card/30 p-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
                  {/* Face & Sheet Reference */}
                  <div className="flex items-center gap-3">
                    {props.faceRef ? (
                      <FadeImage
                        src={file(props.faceRef)}
                        alt="Character Face"
                        className="size-14 shrink-0 rounded-md border object-cover ring-1 ring-border"
                      />
                    ) : props.sheet ? (
                      <FadeImage
                        src={file(props.sheet)}
                        alt="Character Sheet"
                        className="size-14 shrink-0 rounded-md border object-cover ring-1 ring-border"
                      />
                    ) : (
                      <div className="flex size-14 shrink-0 items-center justify-center rounded-md border bg-muted text-xs text-muted-foreground">
                        No Face
                      </div>
                    )}
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">
                          {inShot.find((x) => x.id === subject)?.name ?? inShot.find((x) => x.on)?.name ?? "Character"}
                        </span>
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-medium text-primary">
                          Ingredients
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        Anchors identity, facial likeness and costume across shots.
                      </span>
                      {props.sheet && (
                        <label data-tour="from-key" className="mt-0.5 flex items-center gap-1.5 text-xs text-foreground/80 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={fromKey}
                            onChange={(e) => setFromKey(e.target.checked)}
                            className="accent-primary"
                          />
                          <span>Start take from Key 1 (anchors character pose/set placement)</span>
                        </label>
                      )}
                    </div>
                  </div>

                  {/* Dialogue line */}
                  <div className="flex min-w-[240px] flex-1 flex-col gap-1.5 sm:max-w-md">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">Says (Spoken Dialogue)</span>
                      {says.text.trim() && (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {says.text.trim().split(/\s+/).length} words
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Input
                        value={says.text}
                        onChange={(e) => {
                          const text = e.target.value;
                          setSays((s) => ({ ...s, text }));
                          saveLine(props.projectId, { who: says.who, text });
                        }}
                        placeholder='Character line, e.g. "We need to leave before the sun sets."'
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Expressions */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">Expression & Acting</span>
                    {expression && (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                        Current: {expression}
                      </span>
                    )}
                  </div>
                  {face}
                </div>

                {/* Action Beats */}
                <div className="grid gap-3 sm:grid-cols-2 border-t pt-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">Opening Action (Beats: Start)</span>
                    <Input
                      value={beats.start}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBeats((b) => ({ ...b, start: val }));
                        saveBeats(props.projectId, { ...beats, start: val });
                      }}
                      placeholder="e.g. stands still, breathing slowly"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">Halfway Transition (Beats: Then)</span>
                    <Input
                      value={beats.then}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBeats((b) => ({ ...b, then: val }));
                        saveBeats(props.projectId, { ...beats, then: val });
                      }}
                      placeholder="e.g. turns toward the camera"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div id="keyframes" className="flex scroll-mt-6 flex-col gap-2">
                {!character && (
                  <label data-tour="end-on-key" className="flex items-start gap-2 rounded-md border bg-card/40 px-3 py-2 text-xs" title="The clay clip moves the camera; the painted last key also guides the take's last frame">
                    <input type="checkbox" checked={endOnKey} disabled={busy} onChange={(e) => setEndOnKey(e.target.checked)} className="mt-0.5 accent-primary" />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-foreground">End on the last key</span>
                      <span className="text-muted-foreground">The take starts on Key 1, follows the camera move, and lands on the painted last key (both keys are painted). Off: only Key 1 and the move.</span>
                    </span>
                  </label>
                )}
                {character && !fromKey && (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                    <p className="font-medium">Character Guidance is Active</p>
                    <p className="text-[11px] text-amber-200/80">
                      Takes follow the character sheet by default. Switch the guide to &quot;Camera move&quot; or enable &quot;Start take from Key 1&quot; to follow these 3D camera keyframes.
                    </p>
                  </div>
                )}
                <ShotFrameContext.Provider value={frameValue}>{props.keyPanel}</ShotFrameContext.Provider>
              </div>
            )}
          </div>
          <ModelPrompt projectId={props.projectId} kind={kind} beats={beats} expression={expression} says={says} version={`${props.move}|${inShot.filter((x) => x.on).map((x) => x.id)}|${subject}|${fromKey}|${props.shot?.lockedCamera?.sentence}|${props.shot?.sheet?.drawn}`} locked={props.shot?.lockedCamera?.sentence} edits={edits} onEdits={setEdits} onBeats={setBeats} onSays={setSays} />
        </div>
        </section>

        <aside aria-label="Takes and Assets" {...paneProps("takes", pane, "flex min-w-0 flex-col gap-4 lg:sticky lg:top-[4.25rem] lg:max-h-[calc(100dvh-11.5rem)] lg:overflow-y-auto")}>
          <div className="flex items-center justify-between gap-2 border-b pb-2">
            <div className="flex items-center gap-1 rounded-full border bg-card/60 p-1 text-xs" role="tablist" aria-label="Right sidebar views">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "takes"}
                onClick={() => setRightTab("takes")}
                className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors", rightTab === "takes" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                <Clapperboard className="size-3.5" />
                <span>Takes ({takes.length})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "assets"}
                onClick={() => setRightTab("assets")}
                className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors", rightTab === "assets" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                <Box className="size-3.5" />
                <span>Assets</span>
              </button>
            </div>
            {rightTab === "takes" && takes.length > 0 && (
              <a href={`/api/takes/${props.projectId}`} download className={buttonVariants({ variant: "ghost", size: "sm" })} title="Download all takes (.zip)">
                <Download data-icon="inline-start" />
                Zip
              </a>
            )}
          </div>

          {/* The character back in the middle of the painting's view (a drag or a bad spot can leave
              them far off, or the camera filming empty floor); every shot's blocking moves with them. */}
          <Button variant="outline" size="sm" className="self-start" disabled={locked || running} onClick={() => run(() => centreCharacter(props.projectId))} title="Stand the character in the middle of the stage, facing the camera; the shot's moments move with them">
            <Crosshair data-icon="inline-start" />
            Centre the character
          </Button>

          {rightTab === "takes" ? (
            <TakesRail
              projectId={props.projectId}
              takes={takes}
              picked={props.shot?.picked}
              shotNo={shotNo}
              busy={busy}
              canShoot={canGenerate}
              error={error}
              pendingChanges={pendingChanges}
              lockedCamera={props.shot?.lockedCamera}
              onUnlockCamera={() => run(() => unlockCamera(props.projectId))}
              onChoose={(i) => run(() => pickTake(props.projectId, i))}
              onRecreate={(i) => again(i, takes[i].seed)}
              onTryAgain={(i) => again(i)}
              onDelete={(i) => run(() => deleteTake(props.projectId, i))}
              running={
                running && props.job ? (
                  <PendingTake job={props.job} character={character} waiting={props.keysRunning} expected={expected * count} preview={startsFrom ? file(startsFrom) : undefined} onStop={() => cancelShot(props.projectId)} />
                ) : null
              }
            />
          ) : (
            <AssetShelf items={inShot} assets={camera?.assets ?? []} carried={carried} mainImage={props.faceRef ?? props.sheet} fileUrl={file} onCast={setInShotAction} locked={locked || running} />
          )}
        </aside>
      </div>
      {props.status}
    </>
  );
}
