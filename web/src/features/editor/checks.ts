import type { components } from "@/gen/schema";

type Check = components["schemas"]["Check"];
type CheckResult = components["schemas"]["CheckResult"];
type SuiteRun = components["schemas"]["SuiteRun"];
type SuiteRunSummary = components["schemas"]["SuiteRunSummary"];
type Test = components["schemas"]["Test"];
type TestResult = components["schemas"]["TestResult"];

// readValue reads a check's value as typed: JSON when it reads as JSON, and
// the text itself otherwise, so 404 is a number, vip is text, and "404" is
// text too. Empty is no value, as exists takes.
export function readValue(text: string): unknown {
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// showValue is a value as readValue reads it back: text that isn't JSON as
// it is, and anything else as JSON.
export function showValue(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value === "string" && readValue(value) === value) return value;
  return JSON.stringify(value);
}

const shown = (v: unknown) => (v === undefined ? "nothing" : JSON.stringify(v));

// checkSaid is a check and how it went, in a line: "status equals 404" when
// it passed, "status: expected 404, found 200" when it didn't, and why when
// it couldn't be evaluated.
export function checkSaid(check: Check, result: CheckResult): string {
  const what = check.expr ?? check.path ?? "";
  if (result.detail) return `${what}: ${result.detail}`;
  if (check.expr !== undefined) return result.passed ? what : `${what}: false`;
  const value = shown(check.value);
  const expected = {
    equals: [`equals ${value}`, `expected ${value}`],
    contains: [`contains ${value}`, `expected to contain ${value}`],
    exists: ["exists", "expected to exist"],
    below: [`below ${value}`, `expected below ${value}`],
    above: [`above ${value}`, `expected above ${value}`],
  }[check.is ?? "equals"];
  return result.passed
    ? `${what} ${expected[0]}`
    : `${what}: ${expected[1]}, found ${shown(result.found)}`;
}

// lastResults is each test's last result, from suite runs newest first:
// the newest run's that has it, and that run.
export function lastResults(
  runs: SuiteRun[],
): Map<string, { result: TestResult; run: SuiteRun }> {
  const last = new Map<string, { result: TestResult; run: SuiteRun }>();
  for (const run of runs)
    for (const result of run.results)
      if (!last.has(result.test_id)) last.set(result.test_id, { result, run });
  return last;
}

// changedSince says whether a test was changed after a suite run started,
// so the run didn't run it as it stands, and Publish won't count it.
export function changedSince(
  test: Pick<Test, "updated_at">,
  run: SuiteRunSummary | undefined,
): boolean {
  return (
    run !== undefined &&
    Date.parse(test.updated_at) > Date.parse(run.started_at)
  );
}
