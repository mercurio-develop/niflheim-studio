import { Suspense } from "react";
import { ComfyStatus } from "@/features/wizard/components/comfy-status";

// No header bar: the NIFLheim lockup sits over the timeline (step-rail.tsx) and the Comfy badge
// floats at the top right of every step.
export default function ProjectLayout({ children }: LayoutProps<"/p/[id]">) {
  return (
    <div className="relative flex min-h-svh flex-col">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[28rem] bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,var(--glow),transparent)]"
      />
      <div className="fixed top-3 right-4 z-20 rounded-full bg-background/70 backdrop-blur-md">
        <Suspense fallback={null}>
          <ComfyStatus />
        </Suspense>
      </div>
      {children}
    </div>
  );
}
