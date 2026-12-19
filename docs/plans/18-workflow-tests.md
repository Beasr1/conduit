# 18. Workflow tests, for QA

Proposed 2026-11-23, with your answers of that day in it, and accepted
2026-11-29. The queue's item 5: tests that config engineers and QA can
add, the simplest kind first.
Plan 07 holds the direction (2026-10-30); this is its first part, turned
around: QA tests the real APIs of their environment, not stubs.

## Goal

QA can show that a revision of a workflow works against the real APIs of
their environment before it's published. A workflow has a suite of tests,
each an input and checks on the answer. QA runs the suite on any saved
revision. Each test is a real run, kept, so a failure opens to the step
that went wrong. Publish refuses a revision whose last suite run didn't
pass.

## The loop it serves

1. An engineer saves revision 7 of `get-profile`; revision 6 serves.
2. QA writes tests over their environment's data: customer 1001 answers
   200 with tier `gold`; one with no loyalty record, `tier: null`; an
   unknown id, 404.
3. QA runs the suite on revision 7. One fails; its run shows which step
   got what, and QA files it.
4. The engineer saves revision 8. QA runs the same tests on it, untouched.
   They pass, and that's the sign-off.
5. Weeks later the CRM upstream has a new version (plan 16 lists it). QA
   runs the suite on the published revision to catch what broke.

## What's wrong today

- An editor run calls the real APIs with an input, but one input at a
  time, and nothing is saved or checked.
- Nothing carries cases from one revision to the next. Plan 07 put tests
  inside each revision, so a test added makes a new revision, can clash
  with the engineer's draft (412), and has to be carried forward.
- Nothing says a revision was tested, by whom, or that it passed. Publish
  checks only the definition's shape.
- An answer's promised `schema` is checked when saved, never on a run.

## What others do

- **Apigee** tests in an environment against its backends: "Develop and
  test your API proxies in your Apigee development environments, and then
  deploy them to Apigee integration test and production environments" ✓.
  Here each environment is a Conduit of its own (your answer 1).
- **Postman** keeps QA's requests and checks in a collection, and an
  environment picks the servers: "an environment is a set of one or more
  variables that you can reference when sending requests", useful "if
  you're sending a request to a test server or a production server" ✓.
  The suite here is QA's in the same way, beside the workflow rather than
  in a revision (your answer 2).
- **Postman's checks** are a value and a matcher:
  `pm.expect(responseJson.name).to.eql("Jane")`,
  `pm.expect(jsonData.areas).to.include("goods")`,
  `pm.expect({a: 1}).to.have.property('a')` and
  `pm.expect(pm.response.responseTime).to.be.below(200)` ✓. A check row
  here is the same: equals, contains, exists, below and above.
- For later:
  - Postman runs a collection over a data file: "you can choose to use
    custom data for each iteration. Select a valid CSV or JSON file" ✓.
  - Newman runs one from the command line, and "Inbuilt reporters in
    newman are: cli, json, junit, progress and emojitrain" ✓.
  - Step Functions' HybridPath mocks one state while the next "performs an
    actual service call" (07, ✓ 2026-10-30): the next plan's mocking.

## Decided with you (2026-11-23)

- **Live: QA tests the real APIs.** A first draft that day, mocked tests
  on the engine, was turned down. Mocks show the logic, not the APIs (07
  said so), and QA's job is the APIs. Mocked tests stay an engineer's
  tool, for later.
- **One Conduit per environment.** QA's Conduit, with its own database,
  calls QA's APIs; production's calls production's. A test calls whatever
  its Conduit calls, so QA's writes land in QA. Moving a workflow from one
  Conduit to another is a plan of its own. The other options were
  environments inside one Conduit, as Apigee has, or one Conduit calling
  production, with writes mocked.
- **The suite lives beside the workflow**, not in a revision, so the same
  tests run on revision 7, on 8 after a fix, and on the published one once
  an upstream changes. A test added makes no revision and doesn't touch the
  engineer's draft. A test that reads a field a revision lacks just fails.
  This overturns 07's call of 2026-10-30, tests inside each revision.
- **Publish needs the revision's last suite run to have passed.** QA's run
  is kept, who ran it and when, with each test. Publish reads it and calls
  nothing. A workflow with no tests publishes as today. The other options
  were running the suite again at Publish, or no gate.
- **Live only.** Mocking a step, for an SMS or a payment with no sandbox,
  or a failure such as the CRM being down, is the next plan. The other
  option was a test mocking chosen steps now.

## How it works

1. **A test** has:
   - a name, unique among the workflow's tests;
   - an input: the body a caller sends, any JSON;
   - 1–20 checks.

   ```json
   {
     "name": "unknown customer gets 404",
     "input": { "customer_id": "999999" },
     "checks": [
       { "path": "status", "is": "equals", "value": 404 },
       { "path": "body.title", "is": "contains", "value": "not found" },
       { "path": "ms", "is": "below", "value": 2000 }
     ]
   }
   ```

   It's saved on its own, with no revision, edited in place, and archived
   rather than deleted (plan 15), then restored.
2. **A check reads the answer** as a caller gets it:

   | Path | What |
   |---|---|
   | `status` | its status |
   | `headers.<name>` | a header, its name in lower case |
   | `body`, `body.<field>` | its body, a field read as an expression reads one |
   | `ms` | how long the run took |

   | Matcher | Holds when the value at the path |
   |---|---|
   | equals | equals the value, objects and arrays too |
   | contains | is text holding the value, or an array holding an item equal to it |
   | exists | is there at all |
   | below, above | is a number less, or more, than the value |

   - A row can be JSONata instead, true or false over the answer.
   - Every row becomes JSONata, evaluated through `internal/transform`
     with its guardrails, so every check is evaluated one way.
   - A failed row says what it found: `status: expected 404, found 200`.
   - When the answer given promises a schema, the test checks the body
     against it too, and a mismatch fails the test.
3. **A suite run.** QA runs the suite on a saved revision, the one open in
   the editor.
   - Each test runs as a real run of that revision, as `/serve` would run
     it:
     - its input checked against the input schema, so a 400 is an answer a
       check can read;
     - every call real;
     - the answer made as a caller gets it, error bodies and problem
       details too.
   - Each is recorded as a run with the trigger `test`:
     - masked as every run is (plan 17);
     - kept for good;
     - opened like any run, the canvas drawing it.
   - The tests run one after another, in the suite's order, within the
     workflow's share of the server (plan 06).
   - The suite run keeps, for good:
     - the revision;
     - who ran it, and when;
     - for each test: a copy of it as it ran, its run, whether it passed,
       and each check with what it found, masked as its run is.
   - Running one test alone is for writing it. It's kept the same way,
     but doesn't count for Publish.
4. **Publish** refuses a revision unless its latest suite run passed every
   test, and ran the suite as it stands: no test added, changed or
   restored since it started. It's 422 `tests_not_passed`, saying why:
   - never ran;
   - failed, naming the tests;
   - or the suite changed since.

   A workflow with no tests publishes as today.
5. **Through the API**:
   - tests: list, create, update, archive and restore, under
     `/v1/workflows/{id}/tests`;
   - suite runs: `POST /v1/workflows/{id}/suite-runs`, with a revision and
     optionally one test, answers 202; then get one, or the list. A CI job
     starts one and reads it until it ends.
6. **The editor**:
   - a Tests button on the canvas toolbar, beside Runs, Keys and Changes,
     opens a Tests panel;
   - it lists the suite, each test with its last result on this revision,
     with Run suite and Add test. Run suite needs a saved revision, so
     unsaved changes are saved first, as Publish does;
   - a test opens with:
     - Name;
     - Input, JSON, starting as the sample input;
     - Checks, rows of path, matcher and value, JSONata a matcher too;
     - Run this test;
   - a result shows each check, passed or failed with what it found, and
     Open run, which shows the run on the canvas;
   - the revision's latest suite runs: who, when, and how many passed;
   - Publish's refusal says why, and opens the Tests panel;
   - read-only when archived, and a one-line hint on each field (plan 13).
7. **Archive** (plan 15): an archived workflow's tests are read-only, and
   it has no suite runs.
8. **Limits**: 100 tests in a workflow, 20 checks in each, and an input
   within 64 KiB, as a sample is.

## Decided while drafting, yours to overrule

- **A test runs as `/serve` would**, not as the editor's Run: its input
  checked, the served engine, the answer as a caller gets it. It takes no
  caller key; the run says who started it instead.
- **One test after another**, not in parallel. They call real APIs, which
  have rate limits, and QA's data may be read by more than one test.
- **A suite run keeps a copy of each test as it ran**, so a test edited
  later doesn't change what was shown passing.
- **Publish wants the suite as it stands to have passed.** A test added or
  changed after the last suite run means running it again.
- **The answer's promised schema is checked on every test.** It's the
  contract callers were given, and checking it costs QA nothing.
- **A found value is kept masked**, by its run's masker, as everything a
  run keeps is (CLAUDE.md). A test's input and expected values are QA's
  own test data, kept as typed, as a sample input is.
- **Tests sit in the editor's side panel**, so the canvas can draw a
  test's run. A page of their own, for QA who don't use the canvas, was
  the other.

## Steps

- [x] **A. The store, the runner and the API**, tests first:
  - a migration: tests; suite runs and each test's result; `test` added to
    a run's trigger;
  - the runner: a test run, as `Serve` at a revision with the trigger
    `test`, and its answer as `/serve` gives it;
  - checks: rows to JSONata, the answer's schema, and what each found,
    masked;
  - the API: tests and suite runs in `schema/openapi.yaml`, then
    `just gen`; Publish's gate, read inside its transaction; archived
    workflows refused.
- [x] **B. The editor**: the Tests button and panel, a test's form, Run
  suite and Run this test, results with Open run, the latest suite runs,
  Publish's refusal opening the panel, read-only when archived, and hints.
- [x] **C. The rest**:
  - the browser test, against the test upstream: a test written, run on a
    revision and failing, a new revision, the suite run again and passing,
    and Publish refused before and allowed after;
  - mutation checks;
  - docs: this plan, the README, CLAUDE.md, 07's status and its overturned
    call, go.md, web.md and sources.md;
  - the learning repo's chapter on QA tests that live beside what they
    test;
  - a walk in Chromium through nginx, light and dark, desktop and phone,
    with PNGs.

## Done means

- QA writes a test, runs the suite on a revision, and sees which check
  failed, what it found, and the run behind it.
- The same tests run on the next revision without being touched.
- Publish refuses a revision whose suite hasn't passed as it stands, and
  publishes one whose suite has, or a workflow with no tests.
- A served run answers as before.
- `just check` is green.

## Built so far (2026-11-29)

Step A, as planned, but for these, each found while building it:

- **A suite run lives in the runner**, which already sees runs through:
  `Stop` interrupts one, `Wait` waits for it to be recorded, and `Recover`
  marks one a stopped process left running as interrupted. `Stop` now
  takes the runner's lock, so once it returns no suite run starts.
- **A test's answer comes from the HTTP layer**, which answers `/serve`.
  What `ServeWorkflow` made of a run's outcome moved, unchanged, into
  `servedOutcome`. The runner is handed an answerer that makes the answer
  with it, or with `refusal` when the input is refused, and writes it as
  `/serve` writes it, so a test checks exactly what a caller gets. A test
  compares the two, refusals included.
- **A refused input has no run**: `/serve` answers 400 before one begins,
  so the test's result has the answer, and no run to open.
- **Answers' schemas are kept** once compiled, which they weren't, and
  `Program.CheckAnswer` checks a body as `CheckInput` checks an input.
- **Rows become JSONata as planned.** Checked first, gnata compares objects
  and arrays by value, key order aside, and keeps a one-item array as an
  array, so `equals` needs nothing of its own.
- **A header's path needs no backticks**: `headers.content-type`, though
  a dash needs them elsewhere.
- **A test saved as it was changes nothing**, so a suite run that counted
  for it still does. A restore counts as a change.
- **A test that doesn't run says why**: the revision has problems, the
  workflow has its share of runs in progress, or the server stopped. It
  fails the suite run.
- **What a test kept is one document**, `outcome`: the answer, how long it
  took, each check, how the body fails its schema, and why it didn't run.
  The store keeps it as it is given.
- **Publish's refusal names tests only after a run that ended**: one that
  failed, `test_failed`, or one changed since, `test_changed`. With no run,
  or one still going, its detail says so and nothing more.
- **`calledBy` in the web app** says a test's run is "a test", as the
  trigger is new.
- **The Postgres init script is executable now**, with a shebang. On
  Docker Desktop for macOS, bash's `-x` passed on the bind-mounted 644
  file, so the image ran it rather than sourcing it, and failed: a fresh
  clone's `just db-up` exited 126. Found setting up a new machine.

## Built so far (2026-12-03)

Step B, as planned, but for these:

- **Where the draft stands moved into a context**, `SavedContext`
  (`web/src/features/editor/hooks/use-saved.ts`), out of the header's own
  state, unchanged. Run suite and Run this test save unsaved changes first,
  as Publish does, and the header shows that save as its own.
- **A check's value is JSON when it reads as JSON, and text otherwise**:
  `404` is a number, `vip` is text, `"404"` is text too. QA types values
  without quoting every word; the hint says so.
- **A test's last result is the newest suite run's that has it**, read
  back to the newest whole run on the revision. One changed since says so,
  "Changed since it last ran", as Publish won't count that run for it.
- **A test opens in the panel**, with a way back to the list, so Open run
  shows its run on the canvas beside it.
- **A suite run going on is asked about each second** until it ends. There
  is no stream for suite runs; the tests run one after another, quickly.
- **Who ran a suite run isn't shown**: in v1 it's always the API token.
  It shows once there are people to name (plan 08).
- **The panel lists the revision's five latest suite runs**, and the
  archived tests under Archived, each opening read-only with Restore.
- **Publish's refusal for the suite says why in the header** as well as
  opening the Tests panel, as the panel shows each test, not the reason.

## Built (2026-12-03), step C

- **The browser test** (`web/e2e/tests.spec.ts`), against the test
  upstream: a test written in the panel, run alone on revision 1 and
  failing, with what each check found, and its run opened on the canvas;
  Publish refused, as no whole suite run passed; the transform fixed in its
  panel, Run suite saving revision 2 and passing; Publish allowed; served,
  the answer the test asked for.
- **Checks: 29 mutations.** 25 were caught at first. Of the four that
  weren't, one was the same code: with no suite run, every test has no
  result and so counts as changed, so Publish's `e.Ran` was a second
  check of the same thing, and it's gone. Three were closed with a test:
  - a header's path in another case, `headers.Content-Type`;
  - a name of 201 characters, counted as characters;
  - Run this test saving a changed test before it runs.
- **Walked** in Chromium through nginx (`just up`), light and dark,
  desktop and phone: the suite, a test open, its result, its run on the
  canvas, a workflow with no tests, and an archived one. No console
  errors, so nothing the page's CSP refused, and nothing scrolls sideways
  at 390 px. The walk ran one test there, which failed as the stack calls
  only public addresses: `8090 is not a permitted port (80, 443)`, said on
  the run. It found three things, each fixed:
  - **A test from the server opened as unsaved**: the form compared JSON
    as sent, and the server sends a check's keys in its own order. The
    saved copy goes through the form's shape first, with a test.
  - **A check's line broke inside words**, `break-all`; it wraps where
    it can now, `wrap-anywhere`.
  - **The way back from a test read "Tests"** under the panel's own
    title; it's "All tests".
- At phone width the canvas has no room beside the panel (plan 05), as
  every panel.
- The learning repo's chapter is `api-orchestration/13`, on tests that
  live beside what they test.

## Open questions

None that block it. For later:
- mocking a step: the next plan;
- moving a workflow between Conduits, and whether QA's result travels
  with it. Until then, a production Conduit publishing a workflow that
  has tests there needs its suite passed against production;
- a test over a data file, as Postman's iterations;
- a JUnit report for CI;
- a private URL for an unpublished revision, for QA's own tools;
- who may add tests, and who may publish (08's separate permissions);
- a changes-list item (plan 16) asking for a suite run when something a
  workflow uses changes.

## Sources

Read 2026-11-23 ✓.

- Apigee, environments:
  https://docs.cloud.google.com/apigee/docs/api-platform/fundamentals/environments-overview
- Postman, managing environments:
  https://learning.postman.com/docs/sending-requests/variables/managing-environments/
- Postman, test examples:
  https://learning.postman.com/docs/tests-and-scripts/write-scripts/test-examples/
- Postman, data files:
  https://learning.postman.com/docs/collections/running-collections/working-with-data-files/
- Newman: https://github.com/postmanlabs/newman
- Step Functions Local, test cases and HybridPath (07, read 2026-10-30):
  https://docs.aws.amazon.com/step-functions/latest/dg/sfn-local-test-sm-exec.html
