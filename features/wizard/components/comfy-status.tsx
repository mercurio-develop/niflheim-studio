import { connection } from "next/server";
import { comfyHealth, lastVramRefusal, onCloud } from "@/lib/comfy";
import { cn } from "@/lib/utils";

// The ComfyUI mark with a live dot: green when Comfy (Cloud or the local proxy) answers, hollow when not.
// After the VRAM guard refuses a job (local only), the badge names it and the peak it needed.
export async function ComfyStatus() {
  await connection();
  const up = await comfyHealth();
  const cloud = onCloud();
  const refused = cloud ? null : lastVramRefusal();
  const where = cloud ? "Cloud" : "Local";
  const fix = cloud ? "check COMFY_API_KEY and the network" : "start it with mw serve start comfy-proxy (and ComfyUI)";
  const why = refused
    ? refused.missing.length
      ? `${refused.workflow} refused: ${refused.missing.join(", ")} is not installed locally`
      : `${refused.workflow} refused: needs ${refused.peakGb.toFixed(1)} GB, ${refused.freeGb?.toFixed(1)} GB free`
    : null;
  return (
    <span
      className="flex items-center gap-2 rounded-full border px-2 py-1 text-xs text-muted-foreground"
      title={why ?? (up ? `ComfyUI (${where}) is online` : `ComfyUI (${where}) is offline: ${fix}`)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/comfy-logo.svg" alt="ComfyUI" className={cn("size-4 rounded-[4px]", !up && "opacity-50 grayscale")} />
      <span className="relative flex size-2">
        {up && <span className="absolute inset-0 motion-safe:animate-ping rounded-full bg-tone-green/60 [animation-duration:2.4s]" />}
        <span className={cn("relative size-2 rounded-full", up ? "bg-tone-green" : "border border-muted-foreground")} />
      </span>
      <span className={up ? "text-tone-green" : ""}>{where} · {up ? "online" : "offline"}</span>
      {refused && (
        <span className="text-tone-pink">
          · {refused.workflow} refused: {refused.missing.length ? "model not installed" : `needs ${refused.peakGb.toFixed(1)} GB, ${refused.freeGb?.toFixed(1)} GB free`}
        </span>
      )}
    </span>
  );
}
