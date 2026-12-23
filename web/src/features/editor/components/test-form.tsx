import { CheckIcon, ChevronLeftIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Hint } from "@/components/hint";
import { Fields, ReadOnly, useReadOnly } from "@/components/read-only";
import { When } from "@/components/when";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  changedSince,
  checkSaid,
  readValue,
  showValue,
} from "@/features/editor/checks";
import { ExpressionEditor } from "@/components/expression-editor";
import { fieldsAt } from "@/features/editor/expressions";
import { readJSON, showJSON } from "@/features/editor/fields";
import { useSaved } from "@/features/editor/hooks/use-saved";
import {
  useSaveTest,
  useSetTestArchived,
  useStartSuiteRun,
} from "@/features/editor/hooks/use-tests";
import { toneOf, type Went, WentMark } from "@/features/editor/components/went";
import { useEditor } from "@/features/editor/store";
import type { components } from "@/gen/schema";
import { ApiError } from "@/lib/api";

type Check = components["schemas"]["Check"];
type SuiteRunSummary = components["schemas"]["SuiteRunSummary"];
type Test = components["schemas"]["Test"];
type TestFields = components["schemas"]["TestFields"];
type TestResult = components["schemas"]["TestResult"];

const MAX_CHECKS = 20;

// A check as its row edits it: JSONata stands in the matcher's place.
type Matcher = NonNullable<Check["is"]> | "jsonata";
interface Row {
  key: number;
  is: Matcher;
  path: string;
  value: string;
  expr: string;
}

const matchers: [Matcher, string][] = [
  ["equals", "equals"],
  ["contains", "contains"],
  ["exists", "exists"],
  ["below", "below"],
  ["above", "above"],
  ["jsonata", "JSONata"],
];

const rowOf = (c: Check, key: number): Row => ({
  key,
  is: c.expr !== undefined ? "jsonata" : (c.is ?? "equals"),
  path: c.path ?? "",
  value: showValue(c.value),
  expr: c.expr ?? "",
});

function checkOf(r: Row): Check {
  if (r.is === "jsonata") return { expr: r.expr };
  const value = r.is === "exists" ? undefined : readValue(r.value);
  return {
    path: r.path.trim(),
    is: r.is,
    ...(value === undefined ? {} : { value }),
  };
}

// Where the server found something wrong with a test, by field.
function refusedAt(error: unknown) {
  const at = {
    name: [] as string[],
    input: [] as string[],
    other: [] as string[],
  };
  const checks = new Map<number, string[]>();
  if (!(error instanceof ApiError)) return { ...at, checks };
  const errors = error.problem?.errors ?? [];
  if (error.status === 409) at.name.push(error.message);
  else if (errors.length === 0) at.other.push(error.message);
  for (const e of errors) {
    const check = /^\/checks\/(\d+)/.exec(e.pointer)?.[1];
    if (check !== undefined)
      checks.set(Number(check), [
        ...(checks.get(Number(check)) ?? []),
        e.detail,
      ]);
    else if (e.pointer.startsWith("/name")) at.name.push(e.detail);
    else if (e.pointer.startsWith("/input")) at.input.push(e.detail);
    else at.other.push(e.detail);
  }
  return { ...at, checks };
}

// TestForm writes one test (plan 18): its name, the input a caller sends,
// and checks on the answer; Run this test saves it and runs it alone on
// the revision, saving unsaved changes first. Below, its last result there.
// A new test starts with the sample input and one check. An archived test,
// or any test of an archived workflow, is read.
export function TestForm({
  workflow,
  test,
  sample,
  last,
  runs,
  onBack,
  onSaved,
}: {
  workflow: string;
  test: Test | undefined;
  sample: unknown;
  last: { result: TestResult; run: SuiteRunSummary } | undefined;
  runs: SuiteRunSummary[];
  onBack: () => void;
  onSaved: (id: string) => void;
}) {
  const archivedWorkflow = useReadOnly();
  const archived = test?.archived_at !== undefined;
  const readOnly = archivedWorkflow || archived;
  const { base, newer, save: draft, revision } = useSaved();
  const save = useSaveTest(workflow);
  const setArchived = useSetTestArchived(workflow, test?.id ?? "");
  const start = useStartSuiteRun(workflow);
  const [name, setName] = useState(test?.name ?? "");
  const [input, setInput] = useState(showJSON(test ? test.input : sample));
  const [rows, setRows] = useState<Row[]>(() =>
    (test?.checks ?? [{ path: "status", is: "equals", value: 200 }]).map(
      (c, k) => rowOf(c, k),
    ),
  );
  // Each row keeps its key as rows above it go.
  const nextKey = useRef(rows.length);
  const [started, setStarted] = useState<string>();
  const read = readJSON(input);
  const fields: TestFields = {
    name: name.trim(),
    input: read.value ?? null,
    checks: rows.map(checkOf),
  };
  // The saved checks go through a row too, as the server sends a check's
  // keys in its own order.
  const unsaved =
    test === undefined ||
    JSON.stringify(fields) !==
      JSON.stringify({
        name: test.name,
        input: test.input,
        checks: test.checks.map((c, k) => checkOf(rowOf(c, k))),
      });
  const refused = refusedAt(save.error);
  // What a JSONata check reads, for its completion: the answer, its body
  // the last one's.
  const answered = {
    status: 0,
    headers: last?.result.answer?.headers ?? {},
    body: last?.result.answer?.body ?? null,
    ms: 0,
  };
  const running = runs.some((r) => r.id === started && r.status === "running");

  // keep saves the test if it changed, and gives its id.
  async function keep(): Promise<string | undefined> {
    if (read.error !== undefined) return undefined;
    if (test !== undefined && !unsaved) return test.id;
    try {
      const saved = await save.mutateAsync({ id: test?.id, fields });
      onSaved(saved.id);
      return saved.id;
    } catch {
      return undefined; // save.error says why, by field
    }
  }

  async function runIt() {
    const id = await keep();
    if (id === undefined) return;
    const on = await revision();
    if (on === undefined) return;
    try {
      setStarted((await start.mutateAsync({ revision: on, test: id })).id);
    } catch {
      // start.error says why
    }
  }

  const change = (key: number, to: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...to } : r)));

  return (
    <>
      <Button variant="ghost" size="sm" className="self-start" onClick={onBack}>
        <ChevronLeftIcon aria-hidden />
        All tests
      </Button>
      {archived && (
        <p className="text-sm text-muted-foreground">
          Archived <When at={test.archived_at ?? ""} />. It doesn&apos;t run
          with the suite.
        </p>
      )}
      <ReadOnly value={readOnly}>
        <Fields>
          <Field data-invalid={refused.name.length > 0}>
            <div className="flex items-center gap-1">
              <FieldLabel htmlFor="test-name">Name</FieldLabel>
              <Hint about="Name">
                What the test shows, its own among the workflow&apos;s tests.
              </Hint>
            </div>
            <Input
              id="test-name"
              value={name}
              aria-invalid={refused.name.length > 0}
              onChange={(e) => setName(e.target.value)}
            />
            <FieldError errors={refused.name.map((message) => ({ message }))} />
          </Field>
          <Field
            data-invalid={read.error !== undefined || refused.input.length > 0}
          >
            <div className="flex items-center gap-1">
              <FieldLabel htmlFor="test-input">Input</FieldLabel>
              <Hint about="Input">
                The body a caller sends, as JSON. A new test starts with the
                sample input. It&apos;s kept as typed, so use test data.
              </Hint>
            </div>
            <Textarea
              id="test-input"
              className="min-h-24 font-mono leading-normal md:text-xs"
              spellCheck={false}
              aria-invalid={read.error !== undefined}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <FieldError
              errors={[
                ...(read.error === undefined ? [] : [read.error]),
                ...refused.input,
              ].map((message) => ({ message }))}
            />
          </Field>
          <section
            aria-labelledby="test-checks"
            className="flex flex-col gap-2"
          >
            <div className="flex items-center gap-1">
              <h3 id="test-checks" className="text-sm font-medium">
                Checks
              </h3>
              <Hint about="Checks">
                Each reads the answer as a caller gets it: status,
                headers.&lt;name&gt;, body or body.&lt;field&gt;, or ms, how
                long it took. A value is JSON, or text: 404, true, vip.
              </Hint>
            </div>
            {/* A check is a row, read as it's said: what it reads, its
                matcher, then its value, "status equals 200" (plan 18). Only
                what it reads grows, so a matcher is in line from row to row,
                and exists leaves the value's place empty; a value is short,
                so it has 80 px, eight characters. JSONata takes what it
                reads and its value's place, and wraps as it grows, so the
                row's parts sit at its top. */}
            <ol className="flex flex-col gap-2">
              {rows.map((r, k) => (
                <li key={r.key} className="flex flex-col gap-1">
                  <div className="flex items-start gap-2">
                    {r.is === "jsonata" ? (
                      <div className="min-w-0 flex-1">
                        <ExpressionEditor
                          id={`test-check-${r.key}`}
                          label={`Check ${k + 1} expression`}
                          compact
                          variables={[]}
                          placeholder="body.count > 0"
                          value={r.expr}
                          onChange={(expr) => change(r.key, { expr })}
                          fields={(path) => fieldsAt(answered, path)}
                        />
                      </div>
                    ) : (
                      <Input
                        aria-label={`Check ${k + 1} path`}
                        className="min-w-0 flex-1 font-mono md:text-xs"
                        placeholder="status"
                        spellCheck={false}
                        value={r.path}
                        onChange={(e) =>
                          change(r.key, { path: e.target.value })
                        }
                      />
                    )}
                    <Select<Matcher>
                      value={r.is}
                      onValueChange={(is) => is && change(r.key, { is })}
                    >
                      <SelectTrigger
                        aria-label={`Check ${k + 1} matcher`}
                        className="w-25 shrink-0"
                      >
                        <SelectValue>
                          {matchers.find(([m]) => m === r.is)?.[1]}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {matchers.map(([m, label]) => (
                          <SelectItem key={m} value={m}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {r.is === "exists" ? (
                      <span className="w-20 shrink-0" />
                    ) : (
                      r.is !== "jsonata" && (
                        <Input
                          aria-label={`Check ${k + 1} value`}
                          className="w-20 shrink-0 font-mono md:text-xs"
                          placeholder="200"
                          spellCheck={false}
                          value={r.value}
                          onChange={(e) =>
                            change(r.key, { value: e.target.value })
                          }
                        />
                      )
                    )}
                    {!readOnly && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="shrink-0"
                        aria-label={`Remove check ${k + 1}`}
                        disabled={rows.length === 1}
                        onClick={() =>
                          setRows((rs) => rs.filter((x) => x.key !== r.key))
                        }
                      >
                        <XIcon />
                      </Button>
                    )}
                  </div>
                  {(refused.checks.get(k) ?? []).map((message) => (
                    <p key={message} className="text-sm text-destructive">
                      {message}
                    </p>
                  ))}
                </li>
              ))}
            </ol>
            {!readOnly && rows.length < MAX_CHECKS && (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() =>
                  setRows((rs) => [
                    ...rs,
                    rowOf({ path: "", is: "equals" }, nextKey.current++),
                  ])
                }
              >
                Add check
              </Button>
            )}
          </section>
        </Fields>
      </ReadOnly>
      {refused.other.map((message) => (
        <p key={message} role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ))}
      {start.error && (
        <p role="alert" className="text-sm text-destructive">
          Not run. {start.error.message}
        </p>
      )}
      {setArchived.error && (
        <p role="alert" className="text-sm text-destructive">
          {setArchived.error.message}
        </p>
      )}
      {!archivedWorkflow && (
        <div className="flex flex-wrap gap-2">
          {archived ? (
            <Button
              disabled={setArchived.isPending}
              onClick={() => setArchived.mutate(false)}
            >
              {setArchived.isPending ? "Restoring…" : "Restore"}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={
                  !unsaved || save.isPending || read.error !== undefined
                }
                onClick={() => void keep()}
              >
                {save.isPending ? "Saving…" : unsaved ? "Save" : "Saved"}
              </Button>
              <Button
                disabled={
                  read.error !== undefined ||
                  save.isPending ||
                  draft.isPending ||
                  newer ||
                  start.isPending ||
                  running
                }
                onClick={() => void runIt()}
              >
                {running ? "Running…" : "Run this test"}
              </Button>
              {test !== undefined && (
                <Button
                  variant="ghost"
                  className="ml-auto"
                  disabled={setArchived.isPending}
                  onClick={() => setArchived.mutate(true)}
                >
                  Archive
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {last ? (
        <TestOutcome test={test} last={last} />
      ) : (
        test !== undefined && (
          <p className="text-sm text-muted-foreground">
            Not run on revision {base} yet.
          </p>
        )
      )}
    </>
  );
}

// How a test went, as its mark shows it (plan 11), and in a word.
const said: Record<TestResult["status"], { went: Went; said: string }> = {
  passed: { went: "passed", said: "Passed" },
  failed: { went: "failed", said: "Failed" },
  not_run: { went: "none", said: "Didn't run" },
};

// TestOutcome is how a test last went on the revision: each check, passed
// or failed with what it found, the body against the answer's schema, and
// the run behind it, to open on the canvas.
function TestOutcome({
  test,
  last: { result, run },
}: {
  test: Test | undefined;
  last: { result: TestResult; run: SuiteRunSummary };
}) {
  const showRun = useEditor((s) => s.showRun);
  return (
    <section aria-labelledby="test-result" className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <WentMark went={said[result.status].went} />
        <h3
          id="test-result"
          className={`text-sm font-medium ${toneOf(said[result.status].went)}`}
        >
          {said[result.status].said} on revision {run.revision}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground">
        <When at={run.started_at} />
        {result.ms !== undefined && ` · took ${result.ms} ms`}
        {result.answer && ` · answered ${result.answer.status}`}
      </p>
      {test && changedSince(test, run) && (
        <p className="text-sm">Changed since: run it again to count it.</p>
      )}
      {result.detail && <p className="text-sm">{result.detail}</p>}
      {result.checks.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {result.checks.map((c, k) => {
            const check = result.test.checks[k];
            return (
              check && (
                <li key={k} className="flex items-start gap-2">
                  {c.passed ? (
                    <CheckIcon
                      aria-label="Passed"
                      className="h-5 w-4 shrink-0 text-path"
                    />
                  ) : (
                    <XIcon
                      aria-label="Failed"
                      className="h-5 w-4 shrink-0 text-destructive"
                    />
                  )}
                  <span className="min-w-0 font-mono text-xs wrap-anywhere">
                    {checkSaid(check, c)}
                  </span>
                </li>
              )
            );
          })}
        </ul>
      )}
      {(result.schema ?? []).length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <p>The body doesn&apos;t match the answer&apos;s schema:</p>
          <ul className="list-disc pl-4">
            {(result.schema ?? []).map((p) => (
              <li key={`${p.pointer}${p.detail}`}>
                <span className="font-mono text-xs">{p.pointer || "body"}</span>
                : {p.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.answer && (
        <details className="text-sm">
          <summary className="cursor-pointer">Answer</summary>
          <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-2 font-mono text-xs leading-normal">
            {showJSON(result.answer.body) || "No body"}
          </pre>
        </details>
      )}
      {result.run_id ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => result.run_id && showRun(result.run_id)}
        >
          Open run
        </Button>
      ) : (
        result.answer && (
          <p className="text-xs text-muted-foreground">
            Refused before a run began, as its input was.
          </p>
        )
      )}
    </section>
  );
}
