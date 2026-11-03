import { cn } from "@/lib/utils";

// A numbered section heading with its colour dot and one short line.
export function SectionTitle(props: { n: string; tone: string; title: string; line?: string }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      {props.n ? (
        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-sm font-semibold text-background", props.tone)}>{props.n}</span>
      ) : (
        <span className={cn("mt-2.5 ml-2.5 size-2 shrink-0 rounded-full", props.tone)} />
      )}
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="text-lg font-semibold leading-7 tracking-tight">{props.title}</h2>
        {props.line && <p className="line-clamp-2 max-w-prose text-sm leading-5 text-muted-foreground">{props.line}</p>}
      </div>
    </div>
  );
}

// Generate: one composer (prompt + style), one primary button. Earlier sets stay browsable;
// after a pick the section folds to a thumbnail strip with "New concepts".
