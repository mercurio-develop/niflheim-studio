import { Suspense } from "react";
import { sweepStale } from "@/lib/jobs";
import { wizardStates } from "@/features/wizard/states";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { ShotCamera } from "@/features/shot/components/shot-camera";
import { ShotKeyframes } from "@/features/shot/components/shot-keyframes";
import { FilmStatus } from "@/features/shot/components/film-status";
import { takeSteps } from "@/features/shot/take-steps";
import { ShotStep } from "@/features/shot/components/shot-step";
import type { ShotListRow } from "@/features/shot/components/shot-list";
import { asShot, beatsStale, keysProblem, sizeOf, subjectOf, suggestedKind } from "@/features/shot/state";
import { namedCaptions, whoOf } from "@/features/shot/ingredients";
import { NextBar } from "@/features/wizard/components/next-bar";
import { StepRail } from "@/features/wizard/components/step-rail";
import { mainInShot, placementStale, shotAssets, stepStates } from "@/lib/progress";
import { previousInReel, reelOrder } from "@/features/reel/clips";
import { allShots, getProject, type Project } from "@/lib/store";

async function Shot({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A job left running or waiting by a server restart would lock the project for good (lib/jobs.ts).
  await sweepStale(id);
  const project = await getProject(id);
  if (!project) notFound();
  if (!project.character.doneAt) redirect(`/p/${id}/character`);
  // Only a stage never built sends Film back to Place. An out-of-date one opens Film and says why.
  const scene = stepStates(project).scene;
  if (scene === "todo") redirect(`/p/${id}/scene`);
  const staleWhy = scene === "stale" ? whyStale(project) : null;
  // Captions shown with the character named as the take will say them.
  const k = project.keyframes && { ...project.keyframes, captions: namedCaptions(asShot(project)) };
  const seconds = project.keyframes?.full !== undefined ? (project.keyframes.frames.at(-1)! + 1) / 24 : (project.camera?.seconds ?? 4);
  const ready = !keysProblem(project);
  // The shot before this one, which this one can continue from once it has a take.
  const prev = previousInReel(project);
  const view = asShot(project);
  const off = project.shot?.off ?? [];
  const inShot = [{ id: "main", name: whoOf(project.character.prompt ?? "").name.replace(/^the /, "") || "The character" }, ...(project.sceneAssets ?? []).filter((a) => a.at).map((a) => ({ id: a.id, name: a.name }))].map((x) => ({ ...x, on: !off.includes(x.id) }));
  const continuity = prev ? { from: prev.name, hasTake: !!prev.shot?.takes.length, seeded: project.seededFrom ?? null } : null;
  // The Film's left list, in the reel's order: key 1, size, what happens, how far it got, the chosen take.
  const byId = new Map(allShots(project).map((s) => [s.id, s]));
  const shots = reelOrder(project).map((sid): ShotListRow => {
    const s = byId.get(sid)!;
    const picked = s.shot?.picked !== undefined ? s.shot.takes[s.shot.picked] : undefined;
    const running = s.active && project.jobs.shot?.status === "running";
    const key1 = s.keyframes?.keys[0] ?? s.seededFrom?.frame ?? null;
    return {
      id: s.id, name: s.name, active: s.active, picked: !!picked, key1, size: sizeOf(s.camera) ?? null, line: s.shot?.action ?? "",
      state: running ? "running" : picked ? "chosen" : s.shot?.takes.length ? "takes" : key1 ? "keys" : "empty",
      chosen: picked ? (picked.strip ?? null) : null,
    };
  });
  // The NextBar's status: how many shots have a chosen take, and whether one is rendering now.
  const chosen = shots.filter((s) => s.state === "chosen").length;
  const rendering = shots.some((s) => s.state === "running");
  const status = rendering
    ? (project.jobs.shot?.detail ?? "Rendering a take...")
    : chosen === shots.length
      ? `All ${shots.length} ${shots.length === 1 ? "shot has" : "shots have"} a chosen take.`
      : `${chosen} of ${shots.length} shots have a chosen take. Pick a take to put a shot in the reel.`;
  return (
    <main className="flex w-full flex-1 flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
        <StepRail projectId={id} active="shot" states={wizardStates(project)} />
        {staleWhy && (
          <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-primary px-4 py-2.5 text-sm">
            <span>
              <span className="font-medium text-primary">The stage is out of date.</span> <span className="text-muted-foreground">{staleWhy}</span>
            </span>
            <Link href={`/p/${id}/scene`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Fix it in Place
            </Link>
          </div>
        )}
      </div>
      <ShotStep
        key={project.activeShot}
        shots={shots}
        joins={project.reel?.joins ?? []}
        status={<FilmStatus jobs={project.jobs} />}
        projectId={id} keyframes={k ?? null} ready={ready} seconds={seconds} shot={project.shot ?? null} job={project.jobs.shot}
        suggested={suggestedKind(project)}
        move={project.camera?.move ?? "static"}
        inShot={inShot}
        subject={subjectOf(project)?.id ?? null}
        expressions={project.expressions ?? []}
        sheet={view.sheet?.drawn ?? null}
        faceRef={view.sheet?.cells.find((c) => c.id === "face-front")?.image ?? null}
        choices={{
          expressions: (project.sheet?.cells ?? []).filter((c) => c.kind === "expression" && c.image).map((c) => ({ id: c.id, label: c.label })),
          poses: (project.poses ?? []).filter((x) => x.views.front).map((x) => ({ id: x.id, label: x.label })),
          props: view.sceneAssets!.filter((a) => a.at && (a.kind === "character" ? a.cutouts?.front : a.views?.front)).map((a) => ({ id: a.id, label: a.name })),
        }}
        steps={takeSteps(project)}
        keysRunning={["keyframes", "stage", "layout", "shotsheet"].some((j) => project.jobs[j]?.status === "running")}
        cameraPanel={<ShotCamera projectId={id} set={project.set ?? null} placement={project.stage ?? null} camera={project.camera ?? null} blocks={project.blocks ?? []} assets={shotAssets(project)} poses={project.poses ?? []} noMain={!mainInShot(project)} />}
        keyPanel={<ShotKeyframes projectId={id} set={project.set ?? null} placement={project.stage ?? null} camera={project.camera ?? null} keyframes={k ?? null} blocks={project.blocks ?? []} assets={shotAssets(project)} poses={project.poses ?? []} job={project.jobs.keyframes} continuity={continuity} layout={project.layout ?? null} layoutJob={project.jobs.layout} beatsChanged={beatsStale(project)} noMain={!mainInShot(project)} canCut={(project.shot?.kind ?? suggestedKind(project)) === "camera"} others={allShots(project).filter((s) => !s.active && s.shot?.takes.length).map((s) => ({ id: s.id, name: s.name }))} />}
      />
      <NextBar
        back={{ href: `/p/${id}/scene`, label: "Scene" }}
        summary={status}
        next={{ label: "Reel", href: `/p/${id}/export`, disabled: chosen === 0, hint: chosen === 0 ? "Pick a take first" : undefined }}
      />
    </main>
  );
}

// Why Place is out of date, in the words of what changed since the stage was set.
function whyStale(p: Project) {
  if (p.set?.stage && p.set.stage.image !== p.set.image) return "The painting changed since the stage was built: build it again.";
  const why = placementStale(p);
  if (why === "turnaround") return "The person changed since they were placed: place them again.";
  if (why === "set") return "The stage was filled again since the person was placed: place them again.";
  return "Something on the stage changed since it was set.";
}

export default function Page(props: PageProps<"/p/[id]/shot">) {
  return (
    <Suspense>
      <Shot params={props.params} />
    </Suspense>
  );
}
