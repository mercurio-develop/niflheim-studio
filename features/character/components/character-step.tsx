import { allCharacters, charOf, type Job, type Project } from "@/lib/store";
import { historyMoves } from "@/lib/history";
import { characterFresh, characterImage } from "@/lib/progress";
import { TurnaroundSections } from "@/features/turnaround/components/turnaround-step";
import { SectionNav } from "@/components/section-nav";
import { JobPoller } from "@/features/wizard/components/job-poller";
import { JobQueue } from "@/features/wizard/components/job-queue";
import { sectionStates } from "../state";
import { NextBar } from "@/features/wizard/components/next-bar";
import { FadeImage } from "@/components/fade-image";
import { finishCharacter } from "../actions/character";
import { ConceptSection } from "./concept-section";
import { Editor } from "./editor";
import { VoiceFields } from "./voice-fields";
import { VersionsSidebar } from "./versions-sidebar";
import { CharacterRoster, NameField, type RosterCard } from "./character-roster";

// One character's jobs under their plain keys: c1's are the unprefixed ones, another's are
// "<cid>:<key>" (lib/store.ts charKey).
function jobsOf(all: Record<string, Job>, cid: string): Record<string, Job> {
  if (cid === "c1") return Object.fromEntries(Object.entries(all).filter(([k]) => !/^c\d+:/.test(k)));
  return Object.fromEntries(Object.entries(all).flatMap(([k, j]) => (k.startsWith(`${cid}:`) ? [[k.slice(cid.length + 1), j]] : [])));
}
// Next waits only for this step's own jobs (part tags aside): a Scene or Shots job leaves it free.
const own = (k: string) => ["concepts", "mask", "brush", "swap", "restyle", "turnaround", "sheet", "mesh", "hide-masks", "assets", "replicate"].includes(k) || /^(view|asset|pose):/.test(k);
const ownJobOf = (jobs: Record<string, Job>) => Object.entries(jobs).find(([k, j]) => own(k) && !k.endsWith(":tags") && j.status === "running")?.[1];
// Every side of the turnaround painted from the version in use.
function completeOf(p: Project, cid: string) {
  const image = characterImage(p, cid);
  const data = charOf(p, cid);
  const t = data.turnaround;
  const fresh = !!image && t?.source === image;
  // Edit is optional: the version in use feeds the turnaround as soon as it is picked.
  const accepted = !!image;
  return { image, t, fresh, accepted, complete: characterFresh(p, cid) };
}

// A short name for a character never named: the noun the prompt's first phrase ends on, before
// its with/on/based-on details, past articles and describing words ("foxy ladi base on the picture"
// -> "Ladi", "a small red dragon with stubby wings" -> "Dragon"). Proposed, never final: the user
// keeps it or types their own.
const LINK = /^(with|wearing|holding|carrying|in|on|of|who|that|which|based|base|from|and|at|by|for|like|as|is|are)$/i;
const DESCRIBING = /^(a|an|the|this|that|my|small|big|tiny|little|large|huge|tall|short|old|young|cute|red|orange|yellow|green|blue|purple|pink|brown|black|white|gray|grey|golden|silver|dark|light|bright|happy|sad|angry|friendly|cartoon|stylized|chibi|realistic)$|(y|ish|ful|ous|ic|al|ed|ing|less|ive)$/i;
export function proposeName(prompt: string) {
  const words = prompt.toLowerCase().replace(/[^\p{L}\p{N}\s'-]+/gu, " ").split(/\s+/).filter(Boolean);
  const cut = words.findIndex((w) => LINK.test(w));
  const head = cut === -1 ? words.slice(0, 4) : words.slice(0, cut);
  const noun = head.filter((w) => !DESCRIBING.test(w)).at(-1) ?? head.at(-1);
  return noun ? (noun.charAt(0).toUpperCase() + noun.slice(1)).slice(0, 40) : "Character";
}

// The cast, each character a card; the selected one (cid, from ?c=) is open below with every
// section, made through the same actions with its id. Next (to the Scene) waits on c1 only: the
// others are optional extras for the stage.
export function CharacterStep({ project, cid = "c1" }: { project: Project; cid?: string }) {
  const { character: c } = charOf(project, cid);
  const jobs = jobsOf(project.jobs, cid);
  const version = c.current === null ? null : c.versions[c.current];
  const moves = historyMoves(project, cid);
  // Part tags load in the background: only the part chips wait for them, the rest keeps working.
  const polling = Object.values(project.jobs).some((j) => j.status === "running" || j.status === "queued");
  // Every job of the project that runs or waits, for the strip at the top (one runs at a time).
  const queue = Object.entries(project.jobs)
    .filter(([, j]) => j.status === "running" || j.status === "queued")
    .sort(([, a], [, b]) => (a.status === b.status ? a.startedAt.localeCompare(b.startedAt) : a.status === "running" ? -1 : 1))
    .map(([key, j]) => ({ key, status: j.status as "running" | "queued", label: j.detail ?? key, startedAt: j.startedAt }));
  const states = sectionStates(project, cid, jobs);
  // A click while another job runs waits its turn (lib/jobs.ts queueJob), so the sections lock
  // only while this character's turnaround is being made: everything else is painted from it.
  const turnaroundBusy = ["running", "queued"].includes(jobs.turnaround?.status ?? "");
  // A card per character: its picture and how far it got.
  const cards: RosterCard[] = allCharacters(project).map((ch) => {
    const d = ch.data;
    const { image: pic, t: tc, complete: done } = completeOf(project, ch.id);
    const at = d.character.current;
    const views = tc ? Object.values(tc.views).filter((s) => s?.versions.length).length : 0;
    const summary = at === null ? "No concept picked yet" : [`v${at + 1}`, views ? `${views} views${done ? "" : " (not all)"}` : "no turnaround", d.poses?.length ? `${d.poses.length} poses` : "", d.mesh ? "3D" : ""].filter(Boolean).join(" · ");
    const running = Object.entries(jobsOf(project.jobs, ch.id)).some(([k, j]) => own(k) && j.status === "running");
    // c1 never named: its card proposes a short name instead of the prompt's first words.
    const proposed = ch.id === "c1" && !project.characterName?.trim();
    return { id: ch.id, name: proposed ? proposeName(project.character.prompt ?? "") : ch.name, proposed, image: pic ?? null, summary, done, running };
  });
  // The history only waits for the jobs that add a character version (each makes its result the
  // current one); a turnaround, a 3D model or a Scene job leaves it free to browse.
  const editing = ["concepts", "mask", "brush", "swap", "restyle", "tags"].some((k) => jobs[k]?.status === "running");
  // The turnaround is part of this step: Next waits for every view, painted from this version.
  const { image, t, fresh, accepted } = completeOf(project, cid);
  const views = t?.views ?? {};
  const data = charOf(project, cid);
  // Next is c1's: its version, its turnaround, its jobs, whichever character is open.
  const c1 = project.character;
  const v1 = c1.current === null ? null : c1.versions[c1.current];
  const { complete } = completeOf(project, "c1");
  const ownJob = ownJobOf(jobsOf(project.jobs, "c1"));
  // Why Next is off, in words: Edit is still the work, the turnaround belongs to another version,
  // a view or the sheet is missing, or a job of this step is still running.
  // A picked concept is enough to go on; the turnaround and the sheet are optional.
  // The props this character owns: the things they wear or carry, painted on their own for the
  // sheet. They go with the character into every shot, never into Place's objects.
  const owner = cards.find((x) => x.id === cid) ?? cards[0];
  const owned = (data.sheet?.cells ?? []).filter((x) => x.kind === "item" && (x.cutout ?? x.image));
  const hint = !v1 ? undefined : ownJob ? `Wait: ${ownJob.detail ?? "a job is running"}` : undefined;

  return (
    <>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
        <JobPoller running={polling} />
        <SectionNav
          items={[
            { id: "concept", n: "1", title: "Concept", tone: "bg-tone-yellow", ...states.concept },
            ...(version
              ? [
                  { id: "edit", n: "2", title: "Edit", tone: "bg-primary", ...states.edit },
                  { id: "turnaround", n: "3", title: "Turnaround", tone: "bg-tone-lilac", ...states.turnaround },
                  { id: "sheet", n: "4", title: "Sheet", tone: "bg-tone-lilac", ...states.sheet },
                  { id: "poses", n: "·", title: "Poses", tone: "bg-tone-lilac", ...states.poses },
                  { id: "model", n: "5", title: "3D model", tone: "bg-tone-cyan", ...states.model },
                ]
              : []),
          ]}
        />
        <div className="flex min-w-0 flex-col gap-10">
          <div className="nifl-enter flex flex-col gap-1">
            <span className="font-mono text-xs text-muted-foreground">01 · Character</span>
            <h1 className="text-2xl font-semibold tracking-tight">Make your characters</h1>
          </div>
          <JobQueue projectId={project.id} rows={queue} />

          {(() => {
            const open = cards.find((x) => x.id === cid) ?? cards[0];
            return <NameField key={`${open.id}:${open.name}:${open.proposed ? 1 : 0}`} projectId={project.id} cid={open.id} name={open.name} proposed={open.proposed} />;
          })()}

          <CharacterRoster projectId={project.id} selected={cid} cards={cards} />

          <div className="nifl-enter" style={{ "--i": 1 } as React.CSSProperties}>
            <ConceptSection
              key={`${cid}-${version ? "has" : "none"}`}
              projectId={project.id}
              cid={cid}
              prompt={c.prompt}
              style={c.style ?? "painterly"}
              seed={c.seed}
              count={c.count ?? 4}
              reference={c.reference ?? null}
              concepts={c.concepts}
              sets={c.sets ?? []}
              pickedImage={version?.image ?? null}
              hasVersion={!!version}
              job={jobs.concepts}
            />
          </div>

          <VoiceFields key={`${cid}:${data.manner ?? ""}:${data.voice ?? ""}`} projectId={project.id} cid={cid} manner={data.manner ?? ""} voice={data.voice ?? ""} />

          {version && (
            <div className="nifl-enter" style={{ "--i": 2 } as React.CSSProperties}>
              <Editor
                key={`${cid}-${c.current}`}
                id="edit"
                cid={cid}
                open={editing}
                projectId={project.id}
                version={version}
                parentImage={moves.parent === null ? null : c.versions[moves.parent].image}
                moves={moves}
                style={c.style ?? "painterly"}
                jobs={{ mask: jobs.mask, swap: jobs.swap, tags: jobs.tags, brush: jobs.brush, restyle: jobs.restyle }}
                fresh={!t || fresh}
              />
            </div>
          )}

          {version && image && (
            <TurnaroundSections
              key={cid}
              projectId={project.id}
              cid={cid}
              character={image}
              characterLabel={version.label}
              description={c.prompt}
              tags={version.tags ?? []}
              parts={version.parts}
              options={t?.options ?? null}
              views={views}
              fresh={fresh}
              locked={!accepted}
              busy={turnaroundBusy}
              assets={data.assets ?? []}
              poses={data.poses ?? []}
              mesh={data.mesh ?? null}
              sheet={data.sheet ?? null}
              jobs={jobs}
            />
          )}

          {owned.length > 0 && (
            <div id="props" className="nifl-enter flex flex-col gap-2" style={{ "--i": 3 } as React.CSSProperties}>
              <div className="flex flex-col gap-0.5">
                <h2 className="text-sm font-semibold">{owner.name}&apos;s props</h2>
                <p className="text-xs text-muted-foreground">They go with {owner.name} into every shot, not onto the stage. A prop for the stage is made in Scene.</p>
              </div>
              <ul className="flex flex-wrap gap-3">
                {owned.map((x) => (
                  <li key={x.id} className="flex w-24 flex-col gap-1">
                    <FadeImage src={`/api/files/${project.id}/${x.cutout ?? x.image}`} alt={x.label} className="aspect-square w-full rounded border bg-muted object-contain" />
                    <span className="truncate text-xs" title={`${x.label} · ${owner.name}`}>{x.label}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{owner.name}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <VersionsSidebar key={cid} projectId={project.id} cid={cid} versions={c.versions} current={c.current} busy={editing} />
      </div>
      <NextBar
        summary={!v1 ? `Pick a concept for ${cards[0].name} to continue` : <><span className="font-mono text-xs">v{c1.current! + 1}</span> · {v1.label}{complete ? " · every side and the sheet" : ""}</>}
        next={{ label: "Scene", disabled: !v1 || !!ownJob, hint, onNext: finishCharacter.bind(null, project.id, "c1", cards[0].proposed ? cards[0].name : undefined) }}
      />
    </>
  );
}
