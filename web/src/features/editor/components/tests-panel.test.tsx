import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse, type PathParams } from "msw";
import { expect, test } from "vitest";

import type { components } from "@/gen/schema";
import { typeText } from "@/test/expression";
import { choose } from "@/test/choose";
import { renderEditor } from "@/test/editor";
import { shimReactFlow } from "@/test/react-flow";
import { server } from "@/test/server";

type Definition = components["schemas"]["Definition"];
type Revision = components["schemas"]["Revision"];
type Run = components["schemas"]["Run"];
type StartSuiteRun = components["schemas"]["StartSuiteRun"];
type SuiteRun = components["schemas"]["SuiteRun"];
type Test = components["schemas"]["Test"];
type TestFields = components["schemas"]["TestFields"];
type TestResult = components["schemas"]["TestResult"];

shimReactFlow();

const at = "2026-12-03T10:00:00Z";
const later = "2026-12-03T10:05:00Z";

const lookup: Definition = {
  nodes: [
    {
      id: "user",
      kind: "http",
      request: { method: "GET", url: "https://users.example.com/v1/users" },
    },
  ],
  sample_input: { user_id: "7" },
};

const testOf = (t: Partial<Test> & Pick<Test, "id" | "name">): Test => ({
  input: { user_id: "7" },
  checks: [{ path: "status", is: "equals", value: 200 }],
  provenance: { actor: "token" },
  created_at: at,
  updated_at: at,
  ...t,
});

const known = testOf({
  id: "t-1",
  name: "known customer",
  checks: [
    { path: "status", is: "equals", value: 200 },
    { path: "body.tier", is: "equals", value: "vip" },
  ],
});

// failedTier is known's result when the tier wasn't vip.
const failedTier: TestResult = {
  test_id: "t-1",
  test: { name: known.name, input: known.input, checks: known.checks },
  status: "failed",
  run_id: "r-9",
  answer: { status: 200, headers: {}, body: { tier: "standard" } },
  ms: 41,
  checks: [
    { passed: true, found: 200 },
    { passed: false, found: "standard" },
  ],
};

const passed = (t: Test): TestResult => ({
  test_id: t.id,
  test: { name: t.name, input: t.input, checks: t.checks },
  status: "passed",
  checks: t.checks.map(() => ({ passed: true })),
});

const suiteRun = (
  id: string,
  results: TestResult[],
  s: Partial<SuiteRun> = {},
): SuiteRun => ({
  id,
  workflow_id: "wf-1",
  revision: 1,
  whole: true,
  status: results.every((r) => r.status === "passed") ? "passed" : "failed",
  total: results.length,
  passed: results.filter((r) => r.status === "passed").length,
  failed: results.filter((r) => r.status !== "passed").length,
  provenance: { actor: "token" },
  started_at: at,
  ended_at: at,
  results,
  ...s,
});

// serveTests answers the workflow's tests and suite runs as the server
// does, from tests and runs, newest first. A suite run started gives what
// next makes of it, ended. It keeps what was sent, for a test to read.
function serveTests(
  start: Test[],
  runs: SuiteRun[] = [],
  next: (body: StartSuiteRun) => SuiteRun = (b) =>
    suiteRun("s-new", [], { revision: b.revision }),
) {
  const tests = [...start];
  const sent = {
    saved: [] as TestFields[],
    started: [] as StartSuiteRun[],
    archived: [] as string[],
    restored: [] as string[],
    opened: [] as string[],
    // Each save and start, in the order they reached the server.
    order: [] as string[],
  };
  server.use(
    http.get("/api/v1/workflows/wf-1/tests", ({ request }) => {
      const archived =
        new URL(request.url).searchParams.get("archived") === "true";
      return HttpResponse.json({
        tests: tests.filter((t) => (t.archived_at !== undefined) === archived),
      });
    }),
    http.post<PathParams, TestFields>(
      "/api/v1/workflows/wf-1/tests",
      async ({ request }) => {
        const fields = await request.json();
        sent.saved.push(fields);
        sent.order.push("save");
        const made = testOf({ id: "t-new", ...fields });
        tests.push(made);
        return HttpResponse.json<Test>(made, { status: 201 });
      },
    ),
    http.put<{ test: string }, TestFields>(
      "/api/v1/workflows/wf-1/tests/:test",
      async ({ request, params }) => {
        const fields = await request.json();
        sent.saved.push(fields);
        sent.order.push("save");
        const k = tests.findIndex((t) => t.id === params.test);
        tests[k] = { ...tests[k]!, ...fields, updated_at: later };
        return HttpResponse.json<Test>(tests[k]);
      },
    ),
    http.post<{ test: string }>(
      "/api/v1/workflows/wf-1/tests/:test/archive",
      ({ params }) => {
        sent.archived.push(params.test);
        const k = tests.findIndex((t) => t.id === params.test);
        tests[k] = { ...tests[k]!, archived_at: later };
        return HttpResponse.json<Test>(tests[k]);
      },
    ),
    http.post<{ test: string }>(
      "/api/v1/workflows/wf-1/tests/:test/restore",
      ({ params }) => {
        sent.restored.push(params.test);
        const k = tests.findIndex((t) => t.id === params.test);
        const { archived_at, ...kept } = tests[k]!;
        void archived_at;
        tests[k] = kept;
        return HttpResponse.json<Test>(tests[k]);
      },
    ),
    http.get("/api/v1/workflows/wf-1/suite-runs", ({ request }) => {
      const revision = Number(
        new URL(request.url).searchParams.get("revision"),
      );
      return HttpResponse.json({
        suite_runs: runs
          .filter((r) => r.revision === revision)
          .map(({ results, ...summary }) => (void results, summary)),
      });
    }),
    http.get<{ run: string }>(
      "/api/v1/workflows/wf-1/suite-runs/:run",
      ({ params }) =>
        HttpResponse.json<SuiteRun>(runs.find((r) => r.id === params.run)!),
    ),
    http.post<PathParams, StartSuiteRun>(
      "/api/v1/workflows/wf-1/suite-runs",
      async ({ request }) => {
        const body = await request.json();
        sent.started.push(body);
        sent.order.push("start");
        const made = next(body);
        runs.unshift(made);
        const { results, ...summary } = made;
        void results;
        return HttpResponse.json(
          { ...summary, status: "running" },
          {
            status: 202,
          },
        );
      },
    ),
    http.get<{ id: string }>("/api/v1/runs/:id", ({ params }) => {
      sent.opened.push(params.id);
      return HttpResponse.json<Run>({
        id: params.id,
        workflow_id: "wf-1",
        revision: 1,
        trigger: "test",
        status: "succeeded",
        started_at: at,
        ended_at: at,
        input: { user_id: "7" },
        nodes: [],
      });
    }),
  );
  return sent;
}

async function openTests() {
  fireEvent.click(await screen.findByRole("button", { name: "Tests" }));
  return screen.findByRole("complementary", { name: "Tests" });
}

test("the panel lists the suite, each test with its last result on the revision, and its latest suite runs", async () => {
  const unknown = testOf({ id: "t-2", name: "unknown customer gets 404" });
  const fresh = testOf({ id: "t-3", name: "missing user_id is refused" });
  serveTests(
    [known, { ...unknown, updated_at: later }, fresh],
    [suiteRun("s-1", [failedTier, passed(unknown)])],
  );
  renderEditor(lookup);
  const panel = await openTests();
  const row = (name: string) =>
    within(panel).getByRole("button", { name: new RegExp(`^${name}`) });
  await waitFor(() =>
    expect(row("known customer").textContent).toContain("Failed 1 of 2 checks"),
  );
  // Each says how it stands in words beside a mark (plan 11), a failure in
  // the failure colour, and one that hasn't run, or changed since, quietly.
  expect(
    within(row("known customer")).getByText("Failed 1 of 2 checks").className,
  ).toContain("text-destructive");
  // unknown changed after the suite ran it, so Publish wouldn't count it.
  expect(row("unknown customer").textContent).toContain(
    "Changed since it last ran",
  );
  expect(row("missing user_id").textContent).toContain(
    "Not run on this revision",
  );
  expect(
    within(row("missing user_id")).getByText("Not run on this revision")
      .className,
  ).toContain("text-muted-foreground");
  const runs = within(panel).getByRole("region", {
    name: "Suite runs on revision 1",
  });
  expect(runs.textContent).toContain("Failed, 1 of 2");
  expect(within(runs).getByText("Failed, 1 of 2").className).toContain(
    "text-destructive",
  );
});

test("Add test starts from the sample input, types each value as JSON or text, and saves with no revision", async () => {
  const sent = serveTests([]);
  renderEditor(lookup);
  const panel = await openTests();
  expect(
    await within(panel).findByText(
      "No tests yet. Add one: an input, and what the answer should be.",
    ),
  ).toBeTruthy();
  expect(
    within(panel).getByRole("button", { name: "Run suite" }),
  ).toHaveProperty("disabled", true);
  fireEvent.click(within(panel).getByRole("button", { name: "Add test" }));

  const input = within(panel).getByLabelText<HTMLTextAreaElement>("Input");
  expect(JSON.parse(input.value)).toEqual({ user_id: "7" });
  fireEvent.change(within(panel).getByLabelText("Name"), {
    target: { value: "VIP customer" },
  });
  fireEvent.change(within(panel).getByLabelText("Check 1 value"), {
    target: { value: "201" },
  });
  fireEvent.click(within(panel).getByRole("button", { name: "Add check" }));
  fireEvent.change(within(panel).getByLabelText("Check 2 path"), {
    target: { value: "body.tier" },
  });
  fireEvent.change(within(panel).getByLabelText("Check 2 value"), {
    target: { value: "vip" },
  });
  fireEvent.click(within(panel).getByRole("button", { name: "Add check" }));
  await choose("Check 3 matcher", "JSONata");
  typeText(
    within(panel).getByLabelText("Check 3 expression"),
    "body.count > 0",
  );
  fireEvent.click(within(panel).getByRole("button", { name: "Save" }));

  expect(
    await within(panel).findByRole("button", { name: "Saved" }),
  ).toBeTruthy();
  expect(sent.saved).toEqual([
    {
      name: "VIP customer",
      input: { user_id: "7" },
      checks: [
        { path: "status", is: "equals", value: 201 },
        { path: "body.tier", is: "equals", value: "vip" },
        { expr: "body.count > 0" },
      ],
    },
  ]);
});

test("a check reads as it's said, what it reads, its matcher, then its value, and Remove last", async () => {
  serveTests([]);
  renderEditor(lookup);
  const panel = await openTests();
  fireEvent.click(within(panel).getByRole("button", { name: "Add test" }));
  fireEvent.click(within(panel).getByRole("button", { name: "Add check" }));
  fireEvent.click(within(panel).getByRole("button", { name: "Add check" }));
  await choose("Check 2 matcher", "exists");
  await choose("Check 3 matcher", "JSONata");
  // What each row's controls are, in the order they're reached.
  const reached = (n: number) =>
    Array.from(
      (
        within(panel)
          .getByLabelText(`Check ${n} matcher`)
          .closest("li") as HTMLElement
      ).querySelectorAll("[aria-label]"),
      (e) => e.getAttribute("aria-label"),
    );
  expect(reached(1)).toEqual([
    "Check 1 path",
    "Check 1 matcher",
    "Check 1 value",
    "Remove check 1",
  ]);
  expect(reached(2)).toEqual([
    "Check 2 path",
    "Check 2 matcher",
    "Remove check 2",
  ]);
  expect(reached(3)).toEqual([
    "Check 3 expression",
    "Check 3 matcher",
    "Remove check 3",
  ]);
});

test("a check the server refuses says why under its row", async () => {
  serveTests([]);
  server.use(
    http.post("/api/v1/workflows/wf-1/tests", () =>
      HttpResponse.json(
        {
          status: 422,
          code: "invalid_request",
          detail: "The test has problems.",
          errors: [
            {
              code: "invalid_value",
              detail: "below and above take a number",
              pointer: "/checks/0/value",
            },
          ],
        },
        {
          status: 422,
          headers: { "Content-Type": "application/problem+json" },
        },
      ),
    ),
  );
  renderEditor(lookup);
  const panel = await openTests();
  fireEvent.click(within(panel).getByRole("button", { name: "Add test" }));
  fireEvent.change(within(panel).getByLabelText("Name"), {
    target: { value: "slow" },
  });
  fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
  const row = within(panel)
    .getByLabelText("Check 1 path")
    .closest("li") as HTMLElement;
  expect(
    await within(row).findByText("below and above take a number"),
  ).toBeTruthy();
});

test("Run this test runs it alone on the revision, says what each check found, and opens its run", async () => {
  const sent = serveTests([known], [], (b) =>
    suiteRun("s-9", [failedTier], { revision: b.revision, whole: false }),
  );
  renderEditor(lookup);
  const panel = await openTests();
  fireEvent.click(
    await within(panel).findByRole("button", { name: /^known customer/ }),
  );
  expect(within(panel).getByText("Not run on revision 1 yet.")).toBeTruthy();
  fireEvent.click(within(panel).getByRole("button", { name: "Run this test" }));

  const result = await within(panel).findByRole("region", {
    name: "Failed on revision 1",
  });
  expect(sent.started).toEqual([{ revision: 1, test: "t-1" }]);
  expect(sent.saved).toEqual([]);
  expect(within(result).getByText("status equals 200")).toBeTruthy();
  expect(
    within(result).getByText('body.tier: expected "vip", found "standard"'),
  ).toBeTruthy();
  fireEvent.click(within(result).getByRole("button", { name: "Open run" }));
  await waitFor(() => expect(sent.opened).toContain("r-9"));
});

// The server sends a check's keys in its own order, not the form's.
test("a test as the server sends it opens saved", async () => {
  serveTests([
    {
      ...known,
      checks: [
        { is: "equals", path: "status", value: 200 },
        { is: "equals", path: "body.tier", value: "vip" },
      ],
    },
  ]);
  renderEditor(lookup);
  const panel = await openTests();
  fireEvent.click(
    await within(panel).findByRole("button", { name: /^known customer/ }),
  );
  expect(within(panel).getByRole("button", { name: "Saved" })).toHaveProperty(
    "disabled",
    true,
  );
});

test("Run this test saves a changed test first, so it runs as it reads", async () => {
  const sent = serveTests([known], [], (b) =>
    suiteRun("s-9", [failedTier], { revision: b.revision, whole: false }),
  );
  renderEditor(lookup);
  const panel = await openTests();
  fireEvent.click(
    await within(panel).findByRole("button", { name: /^known customer/ }),
  );
  fireEvent.change(within(panel).getByLabelText("Check 2 value"), {
    target: { value: "standard" },
  });
  fireEvent.click(within(panel).getByRole("button", { name: "Run this test" }));
  await waitFor(() => expect(sent.order).toEqual(["save", "start"]));
  expect(sent.saved[0]?.checks[1]).toEqual({
    path: "body.tier",
    is: "equals",
    value: "standard",
  });
  expect(sent.started).toEqual([{ revision: 1, test: "t-1" }]);
});

test("Run suite saves unsaved changes first, and runs the suite on the revision saved", async () => {
  const sent = serveTests([known]);
  const saves: Definition[] = [];
  server.use(
    http.put<PathParams, Definition>(
      "/api/v1/workflows/wf-1/draft",
      async ({ request }) => {
        const body = await request.json();
        saves.push(body);
        return HttpResponse.json<Revision>({
          workflow_id: "wf-1",
          revision: 2,
          definition: body,
          problems: [],
          provenance: { actor: "token" },
          created_at: at,
        });
      },
    ),
  );
  renderEditor(lookup);
  fireEvent.click(
    await screen.findByRole("button", { name: "Workflow settings" }),
  );
  fireEvent.change(screen.getByLabelText("Sample input"), {
    target: { value: '{"user_id": "8"}' },
  });
  const panel = await openTests();
  fireEvent.click(
    await within(panel).findByRole("button", { name: "Run suite" }),
  );
  await waitFor(() => expect(sent.started).toEqual([{ revision: 2 }]));
  expect(saves.map((d) => d.sample_input)).toEqual([{ user_id: "8" }]);
  expect(
    await within(panel).findByText(/^Each test calls revision 2/),
  ).toBeTruthy();
});

test("Publish refused for the suite opens the Tests panel, and says why", async () => {
  serveTests([known]);
  server.use(
    http.post("/api/v1/workflows/wf-1/publish", () =>
      HttpResponse.json(
        {
          status: 422,
          code: "tests_not_passed",
          detail:
            "The suite hasn't run on revision 1. Run it, and publish once it passes.",
          errors: [],
        },
        {
          status: 422,
          headers: { "Content-Type": "application/problem+json" },
        },
      ),
    ),
  );
  renderEditor(lookup);
  fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
  expect(
    await screen.findByRole("complementary", { name: "Tests" }),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /Not published\. The suite hasn't run on revision 1\. Run it, and publish once it passes\./,
    ),
  ).toBeTruthy();
});

test("Archive puts a test away; an archived one is read, and Restore brings it back", async () => {
  const old = testOf({ id: "t-0", name: "old check", archived_at: at });
  const sent = serveTests([known, old]);
  renderEditor(lookup);
  const panel = await openTests();
  fireEvent.click(
    await within(panel).findByRole("button", { name: /^known customer/ }),
  );
  fireEvent.click(within(panel).getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(sent.archived).toEqual(["t-1"]));

  fireEvent.click(within(panel).getByRole("button", { name: "All tests" }));
  const archived = await within(panel).findByRole("region", {
    name: "Archived",
  });
  fireEvent.click(within(archived).getByRole("button", { name: /^old check/ }));
  expect(within(panel).getByLabelText("Name").matches(":disabled")).toBe(true);
  expect(within(panel).queryByRole("button", { name: "Run this test" })).toBe(
    null,
  );
  fireEvent.click(within(panel).getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(sent.restored).toEqual(["t-0"]));
});
