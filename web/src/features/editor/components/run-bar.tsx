import { When } from "@/components/when";
import { Button } from "@/components/ui/button";
import { toneOf, WentMark } from "@/features/editor/components/went";
import { useFollowRun, useRun } from "@/features/editor/hooks/use-runs";
import { calledBy, runHeadline, runWent } from "@/features/editor/runs";
import { useEditor } from "@/features/editor/store";

// RunBar says which run the canvas shows and how it went, follows the run
// while it goes on, and leads to the runs before it, or back to editing. It
// leads as the run list does, with a mark and a word (plan 11), then why it
// failed in full, and its trace, which runs calling each other share (plan
// 06). moved says whether the draft has changed since a revision.
export function RunBar({ moved }: { moved: (revision: number) => boolean }) {
  const id = useEditor((s) => s.run);
  const closeRun = useEditor((s) => s.closeRun);
  const openPanel = useEditor((s) => s.openPanel);
  const run = useRun(id);
  useFollowRun(id, run.data?.status === "running");
  if (!id) return null;
  const went = run.data && runWent(run.data.status);
  const headline = run.data && runHeadline(run.data);
  // nokey: Delete or Backspace on its buttons would otherwise delete what's
  // selected on the canvas.
  return (
    <section
      aria-label="Run shown"
      className="nokey flex basis-full flex-wrap items-start gap-2 rounded-lg border bg-card px-3 py-2 text-sm text-card-foreground"
    >
      {went && <WentMark went={went} />}
      {/* At least 256 px, so on a phone the buttons go under it. */}
      <div className="flex min-w-0 flex-1 basis-64 flex-col">
        {/* A status, so a screen reader hears the run end, and why. */}
        <div role="status">
          {run.data && headline && went ? (
            <>
              <p>
                <span className={`font-medium ${toneOf(went)}`}>
                  {headline.word}
                </span>
                {headline.rest}
                <span className="text-muted-foreground">
                  {" "}
                  · revision {run.data.revision}
                  {run.data.key && ` · ${calledBy(run.data)}`} · started{" "}
                  <When at={run.data.started_at} />
                  {moved(run.data.revision) && " · the draft has changed since"}
                </span>
              </p>
              {run.data.error && (
                <p className="wrap-anywhere">{run.data.error.detail}</p>
              )}
            </>
          ) : (
            <p>{run.isError ? "Couldn't load the run." : "Loading the run…"}</p>
          )}
        </div>
        {run.data?.trace_id && (
          <p className="font-mono text-xs text-muted-foreground">
            trace {run.data.trace_id}
          </p>
        )}
      </div>
      {/* As tall as a line, so the buttons sit level with the first. */}
      <div className="-my-1 ml-auto flex gap-2">
        <Button variant="ghost" size="sm" onClick={() => openPanel("runs")}>
          Runs
        </Button>
        <Button variant="ghost" size="sm" onClick={closeRun}>
          Close run
        </Button>
      </div>
    </section>
  );
}
