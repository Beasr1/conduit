import { When } from "@/components/when";
import { Button } from "@/components/ui/button";
import { toneOf, WentMark } from "@/features/editor/components/went";
import { useRuns } from "@/features/editor/hooks/use-runs";
import { calledBy, runHeadline, runWent } from "@/features/editor/runs";
import { useEditor } from "@/features/editor/store";

// RunList lists a workflow's latest runs, newest first: those started here,
// and those its callers made through its URL. Each leads with how it went,
// a mark and a word (plan 11), then when it started, on which revision and
// where from, then why it failed, cut to two lines; the run bar has it all,
// with the trace runs calling each other share (plan 06). Picking one shows
// it on the canvas.
export function RunList({ workflow }: { workflow: string }) {
  const runs = useRuns(workflow);
  const shown = useEditor((s) => s.run);
  const showRun = useEditor((s) => s.showRun);
  if (runs.isPending)
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (runs.isError)
    return <p className="text-sm text-destructive">Couldn&apos;t load them.</p>;
  if (runs.data.runs.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No runs yet. Run the workflow, or call it at its URL once it&apos;s
        published.
      </p>
    );
  return (
    <ul className="flex flex-col gap-1">
      {runs.data.runs.map((r) => {
        const went = runWent(r.status);
        const { word, rest } = runHeadline(r);
        return (
          <li key={r.id}>
            <Button
              variant="ghost"
              aria-current={r.id === shown || undefined}
              className="h-auto w-full items-start justify-start gap-2 py-2 text-left font-normal whitespace-normal aria-current:bg-muted"
              onClick={() => showRun(r.id)}
            >
              <WentMark went={went} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span>
                  <span className={`font-medium ${toneOf(went)}`}>{word}</span>
                  {rest}
                </span>
                <span className="text-muted-foreground">
                  <When at={r.started_at} /> · revision {r.revision} ·{" "}
                  {calledBy(r)}
                </span>
                {r.error && (
                  <span className="line-clamp-2 wrap-anywhere text-muted-foreground">
                    {r.error.detail}
                  </span>
                )}
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
