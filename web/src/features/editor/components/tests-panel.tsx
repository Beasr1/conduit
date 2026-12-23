import { useState } from "react";

import { useReadOnly } from "@/components/read-only";
import { When } from "@/components/when";
import { Button } from "@/components/ui/button";
import { changedSince, lastResults } from "@/features/editor/checks";
import { TestForm } from "@/features/editor/components/test-form";
import { toneOf, type Went, WentMark } from "@/features/editor/components/went";
import { useSaved } from "@/features/editor/hooks/use-saved";
import {
  useStartSuiteRun,
  useSuiteRuns,
  useTests,
} from "@/features/editor/hooks/use-tests";
import { useEditor } from "@/features/editor/store";
import type { components } from "@/gen/schema";

type SuiteRun = components["schemas"]["SuiteRun"];
type SuiteRunSummary = components["schemas"]["SuiteRunSummary"];
type Test = components["schemas"]["Test"];
type TestResult = components["schemas"]["TestResult"];

// How a suite run went, as its mark shows it (plan 11), and in a word.
const ran: Record<SuiteRunSummary["status"], { went: Went; said: string }> = {
  running: { went: "running", said: "Running" },
  passed: { went: "passed", said: "Passed" },
  failed: { went: "failed", said: "Failed" },
  interrupted: { went: "none", said: "Interrupted" },
};

// stateOf is how a test stands on the revision, as a mark shows it and in
// a few words: its last result there, unless a suite run is on it now, or
// it changed since. One that didn't run, or changed since, is quiet, as
// it has no result to go by.
function stateOf(
  test: Test,
  last: { result: TestResult; run: SuiteRun } | undefined,
  going: SuiteRunSummary | undefined,
): { went: Went; said: string } {
  if (going?.whole) return { went: "running", said: "Running…" };
  if (!last) return { went: "none", said: "Not run on this revision" };
  if (changedSince(test, last.run))
    return { went: "none", said: "Changed since it last ran" };
  const { result } = last;
  if (result.status === "passed") return { went: "passed", said: "Passed" };
  if (result.status === "not_run")
    return { went: "none", said: `Didn't run: ${result.detail ?? ""}` };
  const failed = result.checks.filter((c) => !c.passed).length;
  return {
    went: "failed",
    said:
      failed > 0
        ? `Failed ${failed} of ${result.checks.length} checks`
        : "Failed: the body doesn't match the answer's schema",
  };
}

// TestsPanel is the workflow's tests (plan 18): QA's suite, each test with
// its last result on the revision the draft builds on, Run suite, which
// saves unsaved changes first, and that revision's latest suite runs.
// Publish needs the whole suite to have passed there. A test opens in the
// panel, so the canvas can show its run.
export function TestsPanel({ workflow }: { workflow: string }) {
  const tests = useTests(workflow);
  const readOnly = useReadOnly();
  const sample = useEditor((s) => s.draft.sample_input);
  const { base, newer, save, revision } = useSaved();
  const { runs, details } = useSuiteRuns(workflow, base);
  const start = useStartSuiteRun(workflow);
  // The test open, by its id, or a new one.
  const [open, setOpen] = useState<string | "new">();
  const last = lastResults(details);
  const going = runs.find((r) => r.status === "running");
  const all = tests.data ?? [];
  const active = all.filter((t) => t.archived_at === undefined);
  const archived = all.filter((t) => t.archived_at !== undefined);

  if (open !== undefined) {
    const test = all.find((t) => t.id === open);
    return (
      <TestForm
        key={open}
        workflow={workflow}
        test={test}
        sample={sample}
        last={test && last.get(test.id)}
        runs={runs}
        onBack={() => setOpen(undefined)}
        onSaved={setOpen}
      />
    );
  }

  async function runSuite() {
    const on = await revision();
    if (on === undefined) return;
    try {
      await start.mutateAsync({ revision: on });
    } catch {
      // start.error says why
    }
  }

  // Each test leads with its name, as the list is read for it, and how it
  // stands under it; an archived one says when it was archived instead.
  const list = (shown: Test[]) => (
    <ul className="flex flex-col gap-1">
      {shown.map((t) => {
        const state = t.archived_at
          ? undefined
          : stateOf(t, last.get(t.id), going);
        return (
          <li key={t.id}>
            <Button
              variant="ghost"
              className="h-auto w-full items-start justify-start gap-2 py-2 text-left font-normal whitespace-normal"
              onClick={() => setOpen(t.id)}
            >
              {state && <WentMark went={state.went} />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium wrap-break-word">{t.name}</span>
                {state ? (
                  <span className={toneOf(state.went) || undefined}>
                    {state.said}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    Archived <When at={t.archived_at ?? ""} />
                  </span>
                )}
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Each test calls revision {base} as a caller does, its steps calling
        their APIs for real. Publish needs the whole suite to pass on it.
      </p>
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={
              active.length === 0 ||
              newer ||
              save.isPending ||
              start.isPending ||
              going !== undefined
            }
            onClick={() => void runSuite()}
          >
            {going ? "Running…" : "Run suite"}
          </Button>
          <Button variant="outline" onClick={() => setOpen("new")}>
            Add test
          </Button>
        </div>
      )}
      {start.error && (
        <p role="alert" className="text-sm text-destructive">
          Not run. {start.error.message}
        </p>
      )}
      {tests.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : tests.isError ? (
        <p className="text-sm text-destructive">Couldn&apos;t load them.</p>
      ) : active.length > 0 ? (
        list(active)
      ) : (
        <p className="text-sm text-muted-foreground">
          {readOnly
            ? "No tests."
            : "No tests yet. Add one: an input, and what the answer should be."}
        </p>
      )}
      {runs.length > 0 && (
        <section aria-labelledby="suite-runs" className="flex flex-col gap-1">
          <h3 id="suite-runs" className="text-sm font-medium">
            Suite runs on revision {base}
          </h3>
          <ul className="flex flex-col gap-1 text-sm">
            {runs.slice(0, 5).map((r) => {
              const { went, said } = ran[r.status];
              return (
                <li key={r.id} className="flex items-start gap-2">
                  <WentMark went={went} />
                  <span className="min-w-0 flex-1">
                    <span className={toneOf(went) || undefined}>
                      {r.status === "running"
                        ? said
                        : `${said}, ${r.passed} of ${r.total}`}
                    </span>
                    <span className="text-muted-foreground">
                      {!r.whole && " · one test"} · <When at={r.started_at} />
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {archived.length > 0 && (
        <section
          aria-labelledby="tests-archived"
          className="flex flex-col gap-1"
        >
          <h3 id="tests-archived" className="text-sm font-medium">
            Archived
          </h3>
          {list(archived)}
        </section>
      )}
    </>
  );
}
