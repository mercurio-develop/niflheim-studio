import { Suspense } from "react";
import { sweepStale } from "@/lib/jobs";
import { notFound, redirect } from "next/navigation";
import { reelOrder } from "@/features/reel/clips";
import { effectsOf } from "@/features/reel/effects";
import { reelKey } from "@/features/reel/reel-key";
import { AutopilotPanel } from "@/features/reel/components/autopilot";
import { ReelStep } from "@/features/reel/components/reel-step";
import { StepRail } from "@/features/wizard/components/step-rail";
import { currentFill } from "@/lib/progress";
import { wizardStates } from "@/features/wizard/states";
import { allShots, getProject, reelTake } from "@/lib/store";

async function Export({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A job left running or waiting by a server restart would lock the project for good (lib/jobs.ts).
  await sweepStale(id);
  const project = await getProject(id);
  if (!project) notFound();
  if (!project.character.doneAt) redirect(`/p/${id}/character`);
  const shots = allShots(project);
  const order = reelOrder(project);
  const rows = order.map((sid, i) => {
    const s = shots.find((x) => x.id === sid)!;
    const video = reelTake(s.shot)?.video ?? null;
    const draft = !video && s.shot?.picked !== undefined && !!s.shot.takes[s.shot.picked]?.draft;
    // The PNG this shot's key 1 started from, and whether it is still the last frame of the picked take of the shot before it.
    const prev = i > 0 ? shots.find((x) => x.id === order[i - 1]) : undefined;
    const sf = s.seededFrom;
    const seed = sf ? { frame: sf.frame, from: shots.find((x) => x.id === sf.shot)?.name ?? sf.shot, current: !!prev && sf.shot === prev.id && sf.take === prev.shot?.picked } : null;
    return { shot: s.id, name: s.name, video, draft, seed, effects: video ? effectsOf(id, video) : null, fxJob: project.jobs[`fx-${s.id}`] };
  });
  const joins = project.reel?.joins ?? [];
  const key = reelKey(project);
  const exp = project.reel?.export;
  // What autopilot needs to capture keyframes in the browser: the filled stage and where the
  // character stands (the same for every shot).
  const fill = currentFill(project);
  const st = project.stage;
  const scene =
    fill?.camera?.floor && st?.at && Object.keys(st.cutouts).length
      ? {
          mesh: `/api/files/${id}/${fill.mesh}`,
          camera: fill.camera,
          cutouts: Object.fromEntries(Object.entries(st.cutouts).map(([v, f]) => [v, `/api/files/${id}/${f}`])),
          at: st.at,
          height: st.height,
          turn: st.turn,
          blocks: project.blocks ?? [],
          assets: project.sceneAssets ?? [],
          poses: (project.poses ?? []).map((p) => ({ id: p.id, cutouts: Object.fromEntries(Object.entries(p.cutouts).map(([v, f]) => [v, `/api/files/${id}/${f}`])) })),
        }
      : null;
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-8">
      <StepRail projectId={id} active="export" states={wizardStates(project)} />
      <ReelStep
        autopilot={<AutopilotPanel projectId={id} joins={joins} shots={shots.map((s) => ({ id: s.id, name: s.name, move: s.camera ?? null }))} pilot={project.autopilot ?? null} scene={scene} />}
        projectId={id} rows={rows} joins={joins} export={exp ? { video: exp.video, seconds: exp.seconds, current: exp.key === key } : null} job={project.jobs.reel} />
    </main>
  );
}

export default function Page(props: PageProps<"/p/[id]/export">) {
  return (
    <Suspense>
      <Export params={props.params} />
    </Suspense>
  );
}
