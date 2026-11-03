import { mkdir, readdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { StageCamera } from "./stage-fill";
import type { BeatName, CameraMove } from "./camera";

// Projects live on disk: data/projects/<id>/project.json, step results beside it.
// Image paths in a project are relative to its folder and served by /api/files/<id>/<path>.

export type Job = { status: "queued" | "running" | "done" | "error" | "cancelled"; startedAt: string; error?: string; comfyId?: string; run?: string; detail?: string; record?: JobRecord; boot?: string }; // detail: what this run makes, e.g. the concepts' style. queued: waits for the running job (lib/jobs.ts queueJob). boot: the server run it belongs to; a running or queued job of another run is stale
// What a step reads and makes, by role, project-relative paths (lib/job-sheet.ts). Node ids stay in the workflow call.
export type JobRecord = { description: string; workflow: string; inputs: Record<string, string[]>; outputs: Record<string, string[]> };

export type ViewId = "front" | "threequarter" | "side" | "back" | "top" | "bottom";

export type Version = {
  image: string;
  label: string;
  parts: Record<string, string>; // part name -> mask image, for this version
  tags?: string[]; // parts Florence-2 sees in this version
  parent?: number; // the version this one was made from; Undo goes there
  edit?: Edit; // what made it, so the same change can be repeated on other views
};
// what: the part ("" = a painted selection); change: what it became, or what was added.
// mask/box: the selection and strokes it used (project-relative), so Try again can run it again.
export type Edit = { kind: "change" | "add" | "remove"; what: string; change?: string; mask?: string; box?: { x: number; y: number; width: number; height: number } };

// hide: left out of every view; keep: the hidden ones also kept as assets.
// body: person (two legs), animal (four legs: never upright, never a T-pose) or creature; projects
// from before have none and are read as a person.
export type Body = "person" | "animal" | "creature";
// pose: relaxed (arms down, the default: the sheet's and the stage's views), as designed (the
// concept's own pose), or tpose (older projects; the 3D model no longer needs it).
// items: what they wear or carry, painted on their own for the sheet (at most 3).
export type TurnaroundOptions = { pose: "relaxed" | "designed" | "tpose"; hide: string[]; keep: string[]; extras: ("top" | "bottom")[]; body?: Body; items?: string[] };
export type AssetView = "front" | "threequarter" | "side" | "back";
export type ViewStack = { versions: Version[]; current: number };
// A hidden object: its cutout and mask from the character it came off, and its own views once made.
export type Asset = {
  name: string;
  image: string; // the object on plain grey (what its views are made from), or the whole character if it was not found
  cutout?: string; // the object with a transparent background (none if it was not found)
  mask: string;
  source: string; // the character image it came off
  views?: Partial<Record<AssetView, string>>;
};

// The set: paintings made from a prompt (or uploaded), the one picked, and the 3D stage MoGe
// built from it (a textured depth mesh plus its depth map). stage.image says which painting it
// was built from, so a new pick shows the stage is out of date. stage.fill: the same stage with
// its holes painted from nearby cameras (lib/stage-fill.ts), the views it painted and their
// cameras (nerfstudio transforms.json, for the splat later), and the hole share before/after.
export type SetData = {
  prompt: string;
  style: string;
  paintings: string[]; // every painting made or uploaded, oldest first
  options?: string[]; // the last Paint's paintings, to pick one from (also in paintings)
  seed?: number; // the last Paint's seed; option i used seed + i
  count?: number; // how many options one Paint makes (2 or 4)
  image?: string; // the chosen painting
  stage?: { image: string; mesh: string; depth: string; fill?: StageFill };
  edit?: SetEdit;
};

// The set editor's history (features/scene/actions/set-edit.ts): base is the painting it was
// opened on, versions each edit's result, newest last (each also in options and paintings, so the
// old picture stays one pick away). parts: masks found on the newest version (SAM 3), by name.
export type SetEdit = { base: string; versions: { image: string; label: string }[]; parts?: Record<string, string> };

// camera: the painting's camera in the levelled stage (floor at y = 0, metres); fills made before
// the floor step (2026-10-27) have none and are shown as they were.
export type StageFill = { mesh: string; cameras: string; views: string[]; holes: { before: number; after: number }; camera?: StageCamera };

// The character standing in the set (step 05). cutouts: each turnaround view with its background
// removed (02_cutout), cut from `source` (the front image at the time; a new front makes them
// stale). at: where they stand in the levelled stage (metres, floor y = 0), height: their height
// in metres, turn: which way they face in degrees (0 = towards the painting's camera, positive
// towards screen right). fill: the filled stage mesh `at` was placed on; a rebuilt or refilled set
// moves the floor, so a different current fill makes the placement out of date.
// A greybox shape standing on the stage (metres, floor y = 0): at is the middle of its base, size
// width, height, depth, turn degrees about y. The keyframes paint it as its label ("a wooden cart").
export type Block = { id: string; kind: "box" | "cylinder" | "ramp"; at: [number, number, number]; size: [number, number, number]; turn: number; label: string };
// The character in another pose: its front painted from the turnaround's front, the other three
// views from that, and each cut out for the stage card. A shot picks a pose (and one to switch to).
// One picture of the character's Ingredients reference sheet: a body view in a relaxed pose, a face
// close-up or a thing they wear or carry on its own. Each has its own prompt, so it can be re-rolled
// alone or with the prompt edited; image is the painted picture, cutout the body or item cut out.
// expression: the face close-up with another expression (smiling, angry...), kept out of the base
// sheet; a shot that picks it draws its own sheet with it in the front close-up's place.
export type SheetCell = { id: string; kind: "view" | "face" | "item" | "expression"; label: string; prompt: string; image?: string; cutout?: string };
// rows: what scripts/make_sheet.py drew, top to bottom, so a take's prompt can say each cell by its place.
export type SheetRow = { kind: "faces+items" | "bodies" | "set"; cells: string[] };
// source: the character image the sheet was painted from; a new edit makes it out of date.
export type CharacterSheet = { cells: SheetCell[]; drawn?: string; rows?: SheetRow[]; at?: string; source?: string };
export type CharacterPose = { id: string; label: string; prompt: string; views: Partial<Record<AssetView, string>>; cutouts: Partial<Record<AssetView, string>> };

// An object made for the scene, from a prompt (its concept painted first), an uploaded picture or
// one of the character's assets: its four views, then a coloured 3D model standing on the stage
// (at: the middle of its base, height in metres, turn degrees about y) once placed.
export type SceneAsset = {
  id: string;
  name: string;
  kind?: "object" | "character"; // a character (a cast member) stands as a cut-out card, like the main one
  cutouts?: Partial<Record<AssetView, string>>; // a character's views, cut out
  from: "prompt" | "upload" | "character" | "cast";
  cid?: string; // from "cast": a character made in the Character step (CastMember), standing here
  prompt?: string;
  style?: string; // lib/styles.ts id it is painted in ("keep": an upload as it is); unset: the scene's
  image?: string; // the picture its views are made from
  hold?: boolean; // the picture is kept for editing: no 3D until "Make 3D"
  before?: string[]; // earlier pictures of the object (each edit pushes one), for Undo
  parts?: Record<string, string>; // named parts of the current picture: part -> mask
  views?: Partial<Record<AssetView, string>>;
  glb?: string; // coloured
  at?: [number, number, number];
  height: number;
  turn: number;
};
export type StageData = { source: string; cutouts: Partial<Record<ViewId, string>>; at?: [number, number, number]; height: number; turn: number; fill?: string };

// The character as a 3D model (Hunyuan3D-2 MV from the front, side and back views). front: the
// front view image the shape was made from; a new front makes it out of date. coloured: the same
// mesh with vertex colours projected from the views (scripts/mesh_colour.py); colours: the view
// images they came from, so a fixed view offers "Colour again". Kept beside the turnaround, not
// in it, so a new Generate of the views does not lose it.
export type MeshColourView = "front" | "side" | "back" | "threequarter";
export type Mesh = { glb: string; front: string; at: string; coloured?: string; colours?: Partial<Record<MeshColourView, string>> };

// The scene's camera move rendered through the filled stage (scripts/stage_path.py): a depth video
// for LTX to follow and a colour preview, both 832x480 at 24 fps; holes: the share of each frame
// the stage does not cover. key: the move, placement and stage it was rendered from, so a change
// to any of them shows it is out of date.
export type CameraRender = { depth: string; preview: string; holes: number[]; key: string; at: string };

// Keyframes for the shot: the stage viewer captured at frames 0, 32, 64... of the camera move with
// the character card in (raw), each repainted by Qwen-Image-Edit into one finished frame (keys,
// null until done). One prompt and seed for all, so they share a look; note: what the user asked
// to see in the frame. key: the camera render key (lib/camera.ts renderKey) they were made from.
// detail: each painted key also gets the face and hand pass (03_key_detail).
export type Keyframes = { frames: number[]; raw: string[]; keys: (string | null)[]; prompt: string; note: string; seed: number; key: string; at: string; detail?: boolean; captions?: (string | null)[]; beats?: string; full?: number; beatAt?: (BeatName | null)[]; painted?: (string | null)[]; source?: "upload" }; // source: Key 1 is frame 0 of an imported guide video (follows the video, not the stage). full: the move's last frame when the keys after a cut were dropped
// beatAt: the beat each key shows, set by the user (camera.ts keyBeats; none: spread over the keys).
// painted: the beat words each key was painted with ("": as staged; null: not known, older keys).

// The shot: what happens, and the LTX-2.5 takes of it (MP4 with audio, 768x448, the camera move's
// 8n+1 frames at 24 fps), each guided by the keyframes it was made from (keys: Keyframes.at).
// score: scripts/score_take.py on arrival: camera travel (px of flow), pop-in frames and worst spike.
// draft: a fast look at half size and about half the frames (seed and prompt kept for Shoot full);
// never picked, never in the reel.
export type TakeScore = { travel: number; popins: number; worst: number };
export type Take = { video: string; action: string; seed: number; frames: number; keys: string; seconds: number; at: string; score?: TakeScore; prompt?: string; kind?: ShotKind; layout?: boolean; strip?: string; setup?: TakeSetup; draft?: boolean; guide?: TakeGuide; stageOff?: StageOff }; // strip: frames 0, 30, 60, 90, 120 side by side
// guide: what the take was sent with: the sheet alone, the sheet and Key 1, the clay clip (Layout-to-Render,
// with Key 1) or every key; older takes have none and read it from kind and layout. stageOff: why a
// Character take left Key 1 out though the shot has a stage (a moving shot, keys missing or out of
// date, or Start from the first frame unticked).
export type TakeGuide = "sheet" | "sheet+key1" | "layout" | "layout+end" | "keys";
export type StageOff = "moving" | "keys" | "off";
// What a take was made from, as you set it (shown as what changed since the take before).
export type TakeSetup = { in: string[]; subject?: string; expression?: string; beats: { start: string; then?: string; end?: string }; kind: ShotKind; move: string; seconds: number };
// beats: what happens first, then, and by the end (action joins them, for older readers).
// kind: what guides its takes (decision 0014): "camera", the keyframes along the move (and later the
// stage's clay clip, Layout-to-Render); "character", the character's sheet (Ingredients IC-LoRA), from
// the first key, 5 s. One or the other: Lightricks advises against mixing IC-LoRA guides.
// expression: said in the take's prompt; a sheet holds the face so firmly it goes stiff otherwise.
export type ShotKind = "camera" | "character";
// sheet: the shot's own reference sheet for Character takes: the character's, with a painted
// expression in the front close-up's place, a pose's views, and up to two props (scene assets).
// A Character take draws it itself when the shot's pose, expression or @handles differ from it.
export type ShotSheet = { expression?: string; pose?: string; props: string[]; drawn: string; rows: SheetRow[] };
// keyFace: Key 1 as its face was last matched to a painted expression (an expr- cell id), so a
// take patches it only once per key and expression.
export type KeyFace = { key: string; expression: string };
// pickedBy: One Shoot picked the steadiest take (auto), or you did.
// off: who and what on the stage is left out of this shot ("main": the main character); subject:
// the placed asset the shot is about while the main character is out. line: what one of them says
// in the shot; who is their shot row id ("main" or a placed asset's id), text the words alone.
export type Shot = { action: string; line?: ShotLine; beats?: { start: string; then?: string; end?: string }; negative: string; takes: Take[]; picked?: number; pickedBy?: "auto" | "you"; off?: string[]; subject?: string; kind?: ShotKind; expression?: string; sheet?: ShotSheet; keyFace?: KeyFace; lockedCamera?: LockedCamera };
// The take the reel plays for a shot: its picked take, unless that is a draft.
export const reelTake = (s?: Shot): Take | undefined => {
  const t = s?.picked !== undefined ? s.takes[s.picked] : undefined;
  return t && !t.draft ? t : undefined;
};
export type ShotLine = { who: string; text: string };
// lockedCamera: the camera line of a take that worked, kept for the shot's next takes (only the action
// changes). sentence: the camera words from that take's prompt; move: its setup move; take: its index.
export type LockedCamera = { sentence: string; move: string; take: number };

// One shot of the scene: its name, and (while not active) its move, render, keyframes and takes.
export type ShotRef = { id: string; name: string };
export type ShotData = Pick<Project, "camera" | "cameraRender" | "keyframes" | "shot" | "seededFrom" | "layout">;
export const SHOT_FIELDS = ["camera", "cameraRender", "keyframes", "shot", "seededFrom", "layout"] as const;
// The shot's camera move as a clay clip (every frame of the move drawn from the stage in grey, the
// character a grey shape): the Layout-to-Render IC-LoRA's control video. key: the move and stage it
// was drawn from (lib/camera.ts renderKey + propsKey), so a changed move shows it out of date.
// bare: drawn without the characters (set and props only). A clip with the character's card in it
// made Layout-to-Render copy the card: the take's character stood frozen in one pose whatever the
// beats said. A clip without it is out of date and drawn again.
// source "upload": the user's own greybox playblast (Import video, features/shot/actions/layout.ts
// importClay), not a capture of the stage. It does not follow the stage, so a change there does not
// put it out of date (its key is ""); only a longer move or a new import or capture does.
export type LayoutClip = { clip: string; key: string; frames: number; at: string; bare?: boolean; source?: "stage" | "upload" };
// A shot that continues another: the take it continues, and that take's last frame (a PNG), which
// becomes this shot's key 1 as it is, with no repaint.
export type SeededFrom = { shot: string; take: number; frame: string };

// Every shot with its data, the active one read from the top level.
export function allShots(p: Project): (ShotRef & ShotData & { active: boolean })[] {
  return (p.shots ?? []).map((s) => {
    const active = s.id === p.activeShot;
    const data = active ? Object.fromEntries(SHOT_FIELDS.map((f) => [f, p[f]])) : (p.stash?.[s.id] ?? {});
    return { ...s, ...data, active };
  });
}

// The reel: which shots, in what order, and how each joins the next (cut, a 0.5 s crossfade, a
// dip through black, or a seam: a 1 s LTX bridge from A's last frame to B's first, 03_seam);
// export: the last MP4 made (scripts/reel.py) and what it was made from (key).
// seams: every seam rendered, by the two clips it bridges (seamKey), so a new pick in one shot
// renders only the seams on either side of it and a redo drops just that one.
export type Join = "cut" | "fade" | "dip" | "seam";
export type Seam = { video: string; a: string; b: string; seed: number; at: string };
export const seamKey = (a: string, b: string) => `${a}|${b}`;
export type Reel = { order: string[]; joins: Join[]; export?: { video: string; seconds: number; key: string; at: string }; seams?: Record<string, Seam> };

// Autopilot: per shot what happens and how many takes; the steps it runs in order (keyframes, the
// takes, the pick, then the reel), each with its state, so a reopened page resumes where it stopped.
export type AutopilotShot = { shot: string; include: boolean; action: string; takes: number };
export type AutopilotStep = { shot: string; kind: "keys" | "take" | "pick" | "export"; n?: number; status: "todo" | "running" | "done" | "error"; error?: string };
export type Autopilot = { plan: AutopilotShot[]; join: Join; steps: AutopilotStep[]; state: "idle" | "running" | "done" | "error" | "stopped"; at: string };

// A project holds several characters. The first ("c1") is the top-level character, turnaround,
// assets, poses and mesh, as projects always had; the others ("c2", "c3", ...) are cast members
// with the same fields, so old projects load unchanged.
export type CharacterData = Pick<Project, "character" | "turnaround" | "assets" | "poses" | "mesh" | "sheet" | "manner" | "voice">;
export type CastMember = { id: string; name: string } & CharacterData;
export const CID = /^c[0-9]{1,3}$/;

// One character's data: the project itself for c1, so writes through it land on the legacy fields.
export function charOf(q: Project, cid = "c1"): CharacterData {
  if (cid === "c1") return q;
  const m = q.cast?.find((x) => x.id === cid);
  if (!m) throw new Error("No such character.");
  return m;
}

// c1 is named from the start of its prompt until renamed.
const label = (prompt: string) => {
  const words = prompt.trim().split(/\s+/).slice(0, 4).join(" ");
  return words ? words.slice(0, 40) : "Character 1";
};
export function allCharacters(p: Project): { id: string; name: string; data: CharacterData }[] {
  return [{ id: "c1", name: p.characterName ?? label(p.character.prompt ?? ""), data: p }, ...(p.cast ?? []).map((m) => ({ id: m.id, name: m.name, data: m }))];
}

// Job keys and folders per character, so two characters run jobs side by side; c1 keeps the old ones.
export const charKey = (cid: string | undefined, key: string) => (!cid || cid === "c1" ? key : `${cid}:${key}`);
export const charDir = (cid: string | undefined, dir: string) => (!cid || cid === "c1" ? dir : `characters/${cid}/${dir}`);

// One "Generate" press: the prompt and style it used and the four images it made.
export type ConceptSet = { prompt: string; style: string; seed: number; images: string[] };

export type Project = {
  id: string;
  createdAt: string;
  character: {
    prompt: string;
    style: string; // lib/styles.ts id
    count?: number; // how many concepts one Generate makes (1, 2, 4 or 6)
    reference?: string; // a sketch or image the concepts should follow (pose, silhouette)
    seed: number;
    concepts: string[]; // the current set's images
    sets?: ConceptSet[]; // earlier sets, oldest first; a new set never replaces them
    versions: Version[];
    current: number | null; // index into versions
    accepted?: string; // Looks good: this image may feed the turnaround (Generate paints it)
    doneAt?: string; // the user pressed Next with this version
  };
  turnaround?: {
    source: string; // the character version image the views were made from
    options: TurnaroundOptions; // what the last Generate used
    clean?: string; // the source with the hidden objects removed (what the front is painted from)
    views: Partial<Record<ViewId, ViewStack>>; // each view keeps its own versions, like the character
  };
  assets?: Asset[]; // objects hidden from the turnaround, kept to be made on their own later
  poses?: CharacterPose[]; // the character in other poses (running, angry), for shots to swap in
  mesh?: Mesh; // the character in 3D, made from the turnaround views
  sheet?: CharacterSheet; // the pictures of the Ingredients reference sheet (features/turnaround/actions/sheet.ts)
  manner?: string; // how the character acts and speaks, in words (a take's audio follows it)
  voice?: string; // what the character sounds like, in words
  // character .. voice above are the first character ("c1"); every other one lives in cast.
  characterName?: string; // c1's own name once renamed; otherwise read from its prompt
  cast?: CastMember[];
  expressions?: string[]; // said in words for a take, added on Shots and shared by every shot
  set?: SetData;
  stage?: StageData;
  blocks?: Block[]; // greybox shapes on the stage, painted into what their label says
  sceneAssets?: SceneAsset[]; // objects made for the scene, standing on the stage in 3D
  camera?: CameraMove; // the scene's camera move (lib/camera.ts), aimed at the placed character
  cameraRender?: CameraRender; // the move rendered along its path, for the shot
  keyframes?: Keyframes; // the shot's keyframes along the camera move
  shot?: Shot; // LTX-2.5 takes of the scene
  seededFrom?: SeededFrom; // the active shot starts on another shot's last frame
  layout?: LayoutClip; // the active shot's move as a clay clip, for Layout-to-Render takes
  // A scene has several shots. camera, cameraRender, keyframes and shot above are the active
  // shot's; the others wait in stash under their id and are swapped in when selected.
  shots?: ShotRef[];
  activeShot?: string;
  stash?: Record<string, ShotData>;
  reel?: Reel; // the picked takes put together
  autopilot?: Autopilot; // the reel made in one press
  jobs: Record<string, Job>;
};

const ROOT = path.join(/* turbopackIgnore: true */ process.cwd(), "data", "projects");
const ID = /^[0-9a-f]{10}$/;

export const projectDir = (id: string) => path.join(ROOT, id);
const projectFile = (id: string) => path.join(projectDir(id), "project.json");

export async function createProject(prompt: string): Promise<Project> {
  const project: Project = {
    id: randomBytes(5).toString("hex"),
    createdAt: new Date().toISOString(),
    character: { prompt, style: "kids3d", seed: Math.floor(Math.random() * 2 ** 31), concepts: [], versions: [], current: null },
    jobs: {},
  };
  await mkdir(projectDir(project.id), { recursive: true });
  await save(project);
  return project;
}

// The project the app opens on (/): the newest one nothing was made in yet, so opening the app
// again does not pile up empty projects; else a new one with this prompt.
export async function freshProject(prompt: string): Promise<Project> {
  const ids = (await readdir(ROOT).catch(() => [] as string[])).filter((x) => ID.test(x));
  const empty = (await Promise.all(ids.map(getProject))).filter((p): p is Project => !!p && !p.character.concepts.length && !p.character.versions.length && !p.cast?.length && !Object.keys(p.jobs).length);
  return empty.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? createProject(prompt);
}

export async function getProject(id: string): Promise<Project | null> {
  if (!ID.test(id)) return null;
  try {
    return normalize(JSON.parse(await readFile(projectFile(id), "utf8")));
  } catch {
    return null;
  }
}

// Projects made by older builds miss fields added since; fill them so every page can read them.
function normalize(p: Project): Project {
  normalizeChar(p);
  p.cast ??= [];
  for (const m of p.cast) normalizeChar(m);
  p.jobs ??= {};
  // Projects from before shots: what they have is shot 1.
  if (!p.shots?.length) {
    p.shots = [{ id: "s1", name: "Shot 1" }];
    p.activeShot = "s1";
  }
  p.activeShot ??= p.shots[0].id;
  p.stash ??= {};
  // A shot that continued one since removed starts on its own again (key 1 painted from the stage).
  const ids = new Set(p.shots.map((s) => s.id));
  if (p.seededFrom && !ids.has(p.seededFrom.shot)) delete p.seededFrom;
  for (const d of Object.values(p.stash)) if (d.seededFrom && !ids.has(d.seededFrom.shot)) delete d.seededFrom;
  return p;
}

// One character's defaults, for c1 (the project) and every cast member alike.
function normalizeChar(d: CharacterData) {
  const c = (d.character ??= { prompt: "" } as Project["character"]);
  c.style ??= "painterly";
  c.seed ??= Math.floor(Math.random() * 2 ** 31);
  c.concepts ??= [];
  c.sets ??= [];
  c.versions ??= [];
  c.current ??= null;
  const t = d.turnaround as (Project["turnaround"] & { views: Record<string, unknown> }) | undefined;
  if (t) {
    t.options ??= { pose: "designed", hide: [], keep: [], extras: [] };
    t.options.keep ??= [...t.options.hide];
    t.options.body ??= "person";
    if (t.options.body === "animal") t.options.pose = "designed"; // no T-pose on four legs
    // Turnarounds made before views had versions stored one image per view.
    for (const [k, v] of Object.entries(t.views)) {
      if (typeof v === "string") t.views[k] = { versions: [{ image: v, label: k, parts: {} }], current: 0 };
    }
  }
}

async function save(p: Project) {
  const tmp = `${projectFile(p.id)}.tmp`;
  await writeFile(tmp, JSON.stringify(p, null, 2));
  await rename(tmp, projectFile(p.id));
}

// One writer per project at a time: background jobs and actions both update project.json.
const locks = new Map<string, Promise<unknown>>();

export function updateProject(id: string, fn: (p: Project) => void): Promise<Project> {
  const prev = locks.get(id) ?? Promise.resolve();
  const next = prev.then(async () => {
    const p = await getProject(id);
    if (!p) throw new Error(`no project ${id}`);
    fn(p);
    await save(p);
    return p;
  });
  locks.set(id, next.catch(() => {}));
  return next;
}

// Lock the camera line of a take on the active shot; lockCamera(id, null) unlocks and clears it.
export function lockCamera(id: string, lock: LockedCamera | null): Promise<Project> {
  return updateProject(id, (p) => {
    if (!p.shot) throw new Error("no shot");
    if (lock) p.shot.lockedCamera = lock;
    else delete p.shot.lockedCamera;
  });
}
