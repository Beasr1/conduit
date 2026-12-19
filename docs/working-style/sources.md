# Sources and battle test

What checking the working style against outside sources changed, what it
kept, and what stays contested. Done 2026-10-19.

✓ means re-checked first-hand that day (registry, README, changelog, or the
quoted line on the page). Unmarked links come from the research pass. They
resolve, but their claims weren't re-read.

## Changed

| Area | Was | Now | Why |
|---|---|---|---|
| Precedence | chat > docs > habits > best practice | no ranking; anything can be questioned, with a source | best practice is a reason to push back, not a tiebreaker |
| Go layout | hexagonal, interfaces in central `port/` packages | domain packages, interfaces at the consumer | go.dev: "interfaces generally belong in the package that uses values of the interface type" ✓ [1][2] |
| Router | gin | `net/http` ServeMux (D2) | stdlib has method + path patterns since Go 1.22 [3]; no dependency; gin's `c` used as a context ignores request cancellation by default (measured) |
| Logging | zap behind a shared logger without `With()` | `log/slog` | stdlib, structured, has `With()` [4]. The Go team: "It was never a goal to replace existing third-party logging packages" ✓. zap can run underneath slog through `go.uber.org/zap/exp/zapslog` if profiling ever says logging is hot ✓ |
| Config | kelseyhightower/envconfig | ~50 lines in `internal/config` | envconfig's last release was May 2019 ✓; stdlib is the default |
| Error→HTTP | `map[error]APIError` | ordered slice | map iteration is random, so an error matching two sentinels maps unpredictably |
| Responses | `{success, data, message, errors, meta}` envelope | the resource itself; errors as RFC 9457 problem details | the HTTP status already says success; 9457 is the standard error format, and its `errors[].pointer` example is what the editor and agents need ✓ [28] |
| Fan-out | bare `WaitGroup`, errors dropped with `_` | the scheduler owns state; per-node results; panic recovery | errgroup cancels on the first error, which only fits fail-fast [5] |
| Test doubles | hand-written mocks of repositories | real Postgres, `httptest` upstreams | a real dependency catches what a mock agrees to |
| CI | security scans only, no lint or test | CI runs `just check` | one command, locally and in CI, can't drift |
| Images | `FROM scratch`, no CA certs | `distroless/static` | it ships CA certificates, which outbound HTTPS needs [6] |
| Editor state | Jotai | Zustand | React Flow uses Zustand internally; TanStack says visual editors still need a client store [7][8] |
| Zod | schemas declared, never parsed | validate untrusted edges only; API types from codegen | a rule nobody enforces is noise |
| "no any, no as" | written in docs, broken in code | `no-explicit-any` as a lint error | "Never send an LLM to do a linter's job" [9] |
| TypeScript | latest is 7.0.2 ✓ | pin 6.0 | typescript-eslint 8.71.2 requires `typescript <6.1.0` ✓ |
| JSONata | jsonata-js only | gnata in Go; preview runs on the server | the only maintained JSONata 2.x in Go ✓ [10]; one evaluator means no parity gap. jsonata-js 2.x before 2.2.1 had code-execution advisories ✓ [29], and on `^(a+)+$` it ran 5.2 s past a 100 ms timeout while gnata took 0 ms (measured) |
| Redis | in the spec as the execution cache | not in v1 (D7) | durable records belong in a database [11][12]; one process needs no shared cache |
| SSRF | not applicable before | guard in the dialer, after DNS resolution | OWASP SSRF cheat sheet, case 2: apps that must call arbitrary URLs [13][14] |
| CLAUDE.md | long, everything inline | short; points to these docs | "target under 200 lines per CLAUDE.md file" ✓ [15] |
| Hard rules | prose only, and broken by agents again and again | also deny rules in `.claude/settings.json` for `git commit` / `git push` (recommended, not added) | rules that must always hold belong in settings or hooks [15][16] |
| shadcn primitives | Radix | shadcn's default | "Base UI as the Default", June 2026 ✓ [17] |
| Exact JS versions | `save-exact=true` in `.npmrc` | `saveExact: true` in `web/pnpm-workspace.yaml` | pnpm 12 doesn't read the `.npmrc` line: `pnpm config get save-exact` said `undefined`, and with the YAML setting a real `pnpm add` wrote `7.0.0` (checked 2026-10-20) |
| Base images | tag only | tag + digest, bumped by a bot | Docker: "pin the image version to a specific digest… even if a publisher replaces the tag" ✓ [30] |
| nginx image | official image (master process runs as root) | NGINX's non-root variant on 8080 | its README: "runs NGINX as a non root, unprivileged user" ✓ [31] |
| nginx security headers | headers copied from an older config, including `X-XSS-Protection` | nosniff, Referrer-Policy, Permissions-Policy, COOP, and a CSP chosen by content type with `frame-ancestors`; no `X-XSS-Protection` | OWASP: "Do not set this header or explicitly turn it off"; `frame-ancestors` "obsoletes X-Frame-Options" ✓ [32] |
| nginx header inheritance | `add_header` in locations | `add_header_inherit merge` | a location with its own `add_header` drops every server-level one; `add_header_inherit` arrived in 1.29.3 ✓ [33] |
| nginx access log | JSON including `Authorization` and the query string | JSON with a request id; path only, no credentials | a token in a log is a leaked token (measured: the query string stays out) |
| nginx error log | default level | rate-limit refusals below the logged level | error lines quote the whole request line, query string included (measured 2026-10-25) |
| nginx → server address | `proxy_pass` with a fixed host | Docker's DNS, resolved per request | measured: the server moved from .2 to .4 and requests still reached it |
| Compressing the API's answers | gzip on every JSON answer | a workflow's own answers go uncompressed, as they carry the ETag a save sends back as If-Match | nginx 1.7.3: "weak entity tags are now preserved on response modifications, and strong ones are changed to weak" ✓ [82]; RFC 9110: "An origin server MUST use the strong comparison function when comparing entity tags for If-Match" ✓ [83]. Measured 2026-11-01: a workflow read through nginx came back `W/"42"` compressed, `"42"` without |
| CI actions | `uses: owner/action@v7` | pinned to a full commit SHA, release in a comment | GitHub: pinning to a full-length commit SHA mitigates "a bad actor adding a backdoor to the action's repository" ✓ [34] |
| Installing golangci-lint | `go install` or a `tool` line | the release binary: `just setup` locally, the official action in CI | its docs: `go install`/`tool` installs "aren't guaranteed to work"; they recommend binaries, and their action for CI ✓ [35] |
| Installing corepack | bundled with Node | the npm package, pinned: `just setup` puts it in `.tools/bin`, and the web image installs the same version (Node 26, 2026-11-01) | Node's distribution doc: corepack "is no longer distributed as of Node.js 25.0.0" ✓ [84]; its README: "Corepack is distributed with Node.js from version 14.19.0 up to (but not including) 25.0.0", and otherwise `npm install -g corepack` ✓ [85] |
| Browser sessions | a stateless cookie, its expiry and HMAC, for 12 hours | a sessions table: the cookie holds a random id, signing out deletes it, and it ends after 30 minutes unused or 12 hours (2026-11-01) | OWASP: "deleting a cookie alone does not invalidate a stolen copy of the session ID", and "Common idle timeouts ranges are 2-5 minutes for high-value applications and 15-30 minutes for low risk applications" ✓ [87]. NIST SP 800-63B-4 at AAL2: "The inactivity timeout SHOULD be no more than 1 hour" ✓ [88] |
| Dependency bumps | by hand | Dependabot, with its default 3-day cooldown | Dependabot applies "a default cooldown period of 3 days to version updates, even when cooldown is not configured" ✓ [36] |
| MSW 3 strict mode | `onUnhandledRequest: "error"` | `onUnhandledFrame: "error"` | MSW 3 renamed it; the old option still compiles in plain JS and is ignored at run time (checked in its types and with a probe test, 2026-10-25) |
| openapi-typescript on TS 6 | (its peer range is `typescript: ^5.x`) | used with TypeScript 6.0.3 | generated `src/gen/schema.d.ts` correctly; pnpm reports the unmet peer (checked 2026-10-25) |
| Vulnerable tool dependencies | (none raised before) | raise the requirement directly | kin-openapi v0.142.0 had nine advisories, fixed in v0.143.0–v0.149.0. oapi-codegen v2.8.1 still requires v0.142.0, so we raised it to v0.152.0 ourselves, and `x/mod`/`x/text` to their fixed releases. Generated output is identical; OSV finds 0 vulnerabilities in compiled modules, and the server binary has no third-party modules at all (checked 2026-10-25) |
| New releases | install whatever is latest | nothing younger than about a day | pnpm 12 refused `@tanstack/react-query` 5.104.5, published the day before, with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` (checked 2026-10-20) |
| The tour (plan 13) | offered on a first visit, and from the toolbar | from the toolbar only (your call, 2026-11-02) | NN/g: "Tutorials interrupt users, don't necessarily improve task performance, and are quickly forgotten", and "users frequently skip them"; contextual help, pulled when wanted, "can avoid these pitfalls" ✓ [91] |

## Kept, and backed

| Rule | Backed by |
|---|---|
| Explore, plan, code; skip the plan when the diff fits in a sentence | Anthropic best practices ✓ [16] |
| Verify with a real check; say what ran | "Give Claude a way to verify its work" ✓ [16] |
| Small changes, one logical change per commit | Google small CLs [18]; DORA |
| Trunk-based, short-lived branches | DORA [19] |
| Conventional commits | the spec [20] |
| No speculative abstractions; refactor on the third copy | Sandi Metz, "The Wrong Abstraction" [21] |
| No global state in libraries; wire in `main` | Peter Bourgon, "A theory of modern Go" [22] |
| Pinned toolchains; CI as the real gate | the Go toolchain directive [23]; a past CI toolchain drift |
| goose; pgx without an ORM | familiar; goose 3.29.0 ✓, pgx 5.11.0 ✓ |
| TanStack Query with key factories | TanStack docs [24] |
| React Router | familiar. Contested, see below |
| A step joins its own branches; no extra node for a join (plan 04, 2026-10-28) | Step Functions' Parallel state runs branches "as concurrently as possible, and wait[s] until all branches terminate", its output "an array with one element for each branch" ✓ [39]. n8n is the explicit alternative: its Merge node is how "you combine the separate streams back into one stream" ✓ [40] |
| A step reads every earlier step by name, not only what's handed to it (plan 04, 2026-10-28) | Step Functions added variables on 22 Nov 2024 so a state can "assign data in one state and reference it in any subsequent steps", avoiding "the need to pass data through multiple intermediate states" ✓ [41] |
| An HTTP step's panel splits Request from Response, and the Response side is where a sample goes (plan 04, 2026-10-28) | n8n edits a node's data in its OUTPUT view, where Save "saves your data changes and pins your data" ✓ [42]. In Postman, "an example is a pairing made up of a request and a related response", added by hand or saved from a real one ✓ [43] |
| Samples and a preview of what a step reads and sends come before live runs (plan 04, 2026-10-30) | n8n maps "by dragging and dropping data from the INPUT pane into node parameters. This generates the expression for you" ✓ [45], and pinning saves a node's output "instead of fetching fresh data" ✓ [46]. Zapier: a step's test record is "a representative sample of the step's data", and "you can use its data in subsequent Zap steps by mapping fields"; "Testing is live and may result in changes made in your app" ✓ [47]. Make: a module run once gives "a bundle of information", and "Every item here can be mapped in the next module(s)" ✓ [48] |
| An HTTP step branches on its status through outputs, 2xx and the statuses it lists; any other status still fails the run (plan 04, 2026-10-30) | n8n's HTTP Request node: "By default, the node returns success only when the response returns with a 2xx code. Turn this option on to return success regardless of the code returned" ✓ [49], and a node's On Error setting can "Continue (using error output)" ✓ [50]. Make's HTTP module: "Select Yes if you want the scenario to stop if the request returns a 4xx or 5xx error" ✓ [51]. Step Functions' HTTP Task example catches `States.Http.StatusCode.404` and goes `Next` to a handler state ✓ [52]. Logic Apps sets which statuses of the action before an action runs after [53]; Argo writes `depends: "A.Succeeded \|\| A.Failed"` [54] |
| Connections carry a condition, not a mapping; steps shape data (plan 04, 2026-10-30) | Make adds a filter "between two modules" by clicking "the connecting line"; a bundle that doesn't match has its processing "terminated", one that does is "passed on to the next module" ✓ [55]. Step Functions shapes data on the state, with `Arguments` and `Output` in JSONata [56]; Camunda maps variables on tasks and puts condition expressions on sequence flows [57]; in Pipes and Filters, filters process and pipes connect [58] |
| A step is drawn as blocks, and a click on one opens that part; a connection keeps its condition, opened from its line (plan 04, 2026-10-30) | Make sets a filter up by clicking "the connecting line" between two modules ✓ [55]; Camunda puts condition expressions on sequence flows [57]. Connecting without dragging: the design floor's 2.5.7 row |
| A workflow's API gives answers of its own, one status and one shape each, each joined by one line to the step that gives it; a step joined to several picks the status, giving `{status, body}`, and two answers one run can reach are a problem (plan 04, 2026-10-30, after runs; a line per answer 2026-10-31) | n8n's Respond to Webhook node can "Set the response code to use", and "A second Respond to Webhook node executes after the first one: the workflow ignores it" ✓ [61]. Logic Apps' Response action takes a Status Code, Headers and Body, and "if all Response actions are skipped, the caller receives a 502 Bad Gateway error, even if the workflow finishes successfully" ✓ [62]. API Gateway maps a backend's answers to the API's own statuses, one of them the "default response that is used to catch any response not yet configured" ✓ [63]. Behind its Lambda proxy integration, "API Gateway requires the backend Lambda function to return output according to the following JSON format", with `statusCode` and `body`, and "If the function output is of a different format, API Gateway returns a `502 Bad Gateway` error response"; for a client-side error a function can `return {"statusCode": 400, "body": "Missing parameters of ..."}` ✓ [64]. Conduit answers such a failure 500, as the step is the workflow's own, and fails a run that reaches two answers, where n8n ignores the second |
| The step that answers can be a switch: cases checked in order, each a JSONata condition, a status and a body, the first that holds answering, ending with an Otherwise every switch has (plan 04, 2026-10-31) | Step Functions' Choice state: a rule's "`Condition` field – a JSONata expression that evaluates to true/false"; rules are examined "in the order listed", taking "the first Choice Rule" that matches; `Default` is "Optional, Recommended", and with none, when no rule holds, "the state machine will throw an error" ✓ [65]. n8n's Switch builds "a matching rule for each output", with a "Fallback Output" for an item that "doesn't match any of the rules", "None" by default ✓ [66]. Conduit requires Otherwise, so a run that reaches a switch always answers |
| An answer whose body is `$$`, or reads the steps' headers, is warned about, not refused (plan 04, 2026-10-31) | OWASP API Security Top 10 2023, API3: "The API endpoint exposes properties of an object that are considered sensitive and should not be read by the user"; "Avoid using generic methods such as `to_json()` and `to_string()`"; "Keep returned data structures to the bare minimum"; and "Implement a schema-based response validation mechanism as an extra layer of security" ✓ [67] |
| A response's Unhandled answers a run that gives no answer with the workflow's own body, at the status of the failure's cause: 502 when an upstream failed, 504 when it timed out, 500 otherwise (plan 04, 2026-10-31) | API Gateway's default response is "used to catch any response not yet configured" ✓ [63]. RFC 9110: 502 means "the server, while acting as a gateway or proxy, received an invalid response from an inbound server it accessed while attempting to fulfill the request"; 504, that it "did not receive a timely response from an upstream server it needed to access in order to complete the request"; 500, that it "encountered an unexpected condition that prevented it from fulfilling the request" ✓ [68] |
| A step runs only when every line into it was taken; following whichever of several comes takes a step type of its own, Either (plan 04, 2026-11-01; one step's lines were alternatives until Either was built, the same day) | Airflow: "By default, Airflow will wait for all upstream (direct parents) tasks for a task to be successful before it runs that task"; after a branch, "The `join` task will show up as skipped because its `trigger_rule` is set to `all_success` by default", fixed with `none_failed_min_one_success`: "All upstream tasks have not `failed` or `upstream_failed`, and at least one upstream task has succeeded" ✓ [69]. Camunda's parallel join: "The process instance waits at the parallel gateway until each incoming sequence is taken" ✓ [70]; its inclusive join merges when "All incoming sequence flows have been taken at least once" or "No path exists from any active flow node to the inclusive gateway" ✓ [71], Conduit's rule until now |
| Every step has an Unhandled block, taking what its other blocks don't: a status with no block, or a failure of its own, its JSONata's included; unjoined, the run fails and the response's Unhandled answers (plan 04, 2026-11-01) | Step Functions: "When a state reports an error, Step Functions defaults to failing the **entire** state machine execution"; a `Catch` sends it on, and "Step Functions uses any appropriate retriers first"; `States.ALL` "cannot catch the `States.DataLimitExceeded` terminal error or `Runtime` error types" ✓ [72]. A JSONata failure throws `States.QueryEvaluationError`, and "Your Task, Map, and Parallel states can provide a `Catch` field to catch the error"; what a catcher passes on is shaped there too: "`$states.errorOutput` can be used in the `Catch` field's `Assign` or `Output`" ✓ [73]. n8n's On Error: "Continue (using error output): Continues workflow execution, passing error information to the next node for potential handling" ✓ [50]; a workflow's error workflow "runs if an execution fails" ✓ [74]. Make: "An error handler is connected to a module and is the last module of the error handling route" ✓ [75]. OpenAPI's `default` response covers "responses other than the ones declared for specific HTTP response codes" ✓ [76]. All three tools make a step's catch an opt-in; Conduit draws it on every step. OWASP API8:2023 lists "Error messages include stack traces, or expose other sensitive information" ✓ [77], so Unhandled joined straight to an answer is warned about |
| A transform runs if any of its lines came, once all have ended, its expression making its value from what did, while an HTTP step needs all its lines (plan 04, 2026-11-01; first built as an Either step, one line at a time, each with a value, then a Merge step, then folded into transform) | Camunda's inclusive join merges when "All incoming sequence flows have been taken at least once" or "No path exists from any active flow node to the inclusive gateway" ✓ [71]. Airflow's join after a branch takes `none_failed_min_one_success`: "All upstream tasks have not `failed` or `upstream_failed`, and at least one upstream task has succeeded"; "You almost never want to use all_success or all_failed downstream of a branching operation" ✓ [69]. Make and n8n both call bringing branches back together Merge: Make's "passes data from the active route to any subsequent modules" ✓ [78], n8n's waits "for the execution of all connected inputs" ✓ [80]. An expression that picks by what came does what SSA's Φ does: "a new definition of y called y3 by "choosing" either y1 or y2, depending on the control flow in the past" ✓ [79] |
| A transform's cases are its exits: a tab each, named, with a condition, its JSONata and its own status; the first that holds gives its status and body as an http node's answer would, and the run goes down the lines from its exit; with none holding, the step fails into its Unhandled (plan 04, 2026-11-01) | n8n's Switch routes by rules, each to an output it can name: "Turn this control on to rename the output field to put matching data into"; its Fallback Output says "how to route the workflow when an item doesn't match any of the rules or conditions"; and it can "send the data to the first output matching the conditions" ✓ [81] |
| A tab opens as an arrow key reaches it, and the open panel takes focus (web.md) | The WAI-ARIA tabs pattern recommends tabs "activate automatically when they receive focus" when panels show "without noticeable latency", and a panel whose first content isn't focusable gets `tabindex="0"` ✓ [44] |
| One exit, the response: an answer takes lines from any number of steps, and a run gives the first answer, top to bottom, that one reached, so no step is needed to pick (plan 14, 2026-11-02; a picking step before the card was the same day's first answer) | A Step Functions `Choice` state "examines each of the Choice Rules in the order listed" and goes to "the first Choice Rule in which the variable matches" ✓ [92]: the card's answers are read the same way. Step Functions keeps that choice apart from ending, as "`Choice` states do not support the `End` field" ✓ [92]; you chose one place for both. Its single error handler, a `Parallel` state's `Catch`, stops the rest: "If any branch fails, because of an unhandled error or by transitioning to a `Fail` state, the entire `Parallel` state is considered to have failed and all its branches are stopped" ✓ [93]. Failures joined to an answer don't stop the other branches; "Fail the run" does |
| A line from a step's Unhandled into an answer is a link: the Unhandled names the answer, and the line is drawn, dashed, only while the step, the line or the response is picked, or a run shown took it (plan 14, 2026-11-02) | Node-RED's link nodes "Create virtual wires between flows", and "The virtual connections between Link nodes only become visible in the editor when you select" one of them, drawn dashed ✓ [94] |
| Every run is in a W3C trace, and its calls carry a hop count on in `tracestate`; a call 8 hops in is refused with 508, and one workflow may have a quarter of the run slots (plan 06, 2026-11-02) | Hop counts are how others stop loops: Cloudflare Workers count "how many invocations are left", 16 ✓ [95]; AWS Lambda keeps a count in its trace header and stops at "approximately 16" ✓ [96]; Dataverse stops at a depth of 8 ✓ [97]. W3C Trace Context makes passing `tracestate` on a MUST ✓ [98], though it says its fields' "only purpose ... is to enable trace correlation". No header survives a party that drops it, as one "cannot be trusted" ✓ [99], so the backstop is a share of the slots, the SRE book's "only allowing 25% of your threads to be occupied by any one client" ✓ [100] |
| A step that uses an upstream or a workflow shows only what it keeps, and opens what it uses on that one's page, in a new tab that says so (plan 07, 2026-11-04; until then an upstream was edited from the step too, its request shown locked) | Figma's instances can't change a library's component: "It's not possible to push overrides to components in another file, including published libraries"; you "use the Go to main component action to open the library file" ✓ [108]. WCAG's G201 warns before a new window, which "can be disorienting" ✓ [109]. Back on the editor's tab, TanStack Query "automatically requests fresh data for you in the background" ✓ [110]; headless Chromium fires no `visibilitychange`, so the browser tests do. The locked request it replaced was a disabled `fieldset`, which disables every control in it, a button "is a descendant of a fieldset element whose disabled attribute is specified" ✓ [102]: round a tab list, it disabled the tabs, which Chromium showed and jsdom didn't |
| A secret constant is masked in everything a run keeps or answers, each exact copy replaced by its name, and a preview gets a stand-in, never the value (plan 06, 2026-11-04) | GitHub Actions "automatically redacts the contents of all GitHub secrets that are printed to workflow logs", with the caveat that "Because there are multiple ways a secret value can be transformed, this redaction is not guaranteed" ✓ [111]; OWASP: a secret should "Never be logged (must implement either an encryption or masking approach in place to avoid logging plaintext secrets)" ✓ [112]. Your call to let expressions read a secret, not only an upstream's request, takes that caveat on |
| A workflow is served with keys of its own, one per caller, each named; a key is shown once and kept as its SHA-256 and first 8 characters; rotating gives the old key an expiry, now, an hour, a day or 7 days, and revoking stops it at once; neither deletes it (plan 07, 2026-11-05) | Stripe: "Create as many RAKs as you want and assign them to different parts of your application" ✓; "Save the key value. You can't retrieve it later" ✓; rotating, "both the old and new keys work for up to 7 days" ✓, or "If you choose **Now**, the old key is deleted" ✓ [113]. A fast hash, not a password hash: OWASP's reason for a slow one is that it "makes brute‑force attacks significantly more difficult" ✓ [114], and 256 random bits leave nothing to guess |
| A caller key is letters and digits, 256 bits as a number in base 62, not base64url (plan 07, 2026-11-05) | GitHub's token formats: "One other neat thing about _ is it will reliably select the whole token when you double click on it. Other characters we considered are sometimes included in application word separators and thus will stop highlighting at that character" ✓ [116]. base64url's `-` is in about half of all 256-bit keys (48,461 of 100,000, measured), and 43 base 62 digits hold 256 bits |
| A refused bearer token is told `error="invalid_token"`; a request without one gets the plain challenge (plan 07, 2026-11-05) | RFC 6750 §3: "If the protected resource request included an access token and failed authentication, the resource server SHOULD include the "error" attribute", and "If the request lacks any authentication information (e.g., the client was unaware that authentication is necessary or attempted using an unsupported authentication method), the resource server SHOULD NOT include an error code or other error information" ✓ [117]. Every refused token gets the same one, so it says nothing about which are real |
| A dialog that shows a key once forgets it in `onOpenChangeComplete` (plan 07) | Base UI's `onOpenChangeComplete` is an "Event handler called after any animations complete when the dialog is opened or closed" ✓ [115], read in its 1.9.0 docs; `onOpenChange` hears only the dialog's own closing, so Done, which sets `open`, left the key in the dialog to come back (caught by a test) |
| A browser test names a button exactly where another's name holds it: Save, beside Save as upstream (plan 07) | Playwright's `name`: "By default, matching is case-insensitive and searches for a substring, use exact to control this behavior" ✓ [103] |
| Each row of a step's tabs is named for a screen reader, Blocks and Request (plan 13, 2026-11-02) | The WAI-ARIA tabs pattern: with no visible label, "the `tablist` element has a label provided by aria-label" ✓ [44] |
| Archived is a state you see, read-only, and undone by Restore, not a delete hidden behind a flag (plan 15, 2026-11-07) | GitHub: "You can archive a repository to make it read-only for all users and indicate that it's no longer actively maintained", and "You can also unarchive repositories that have been archived" ✓ [118]. Against hidden soft deletes: "soft deletion logic bleeds out into all parts of your code" ✓ [122], so each place that has to know has a test |
| Names stay taken while archived, so an old URL never reaches something new (plan 15) | GitHub on a renamed repository: "do not reuse the original name", or "redirects to the renamed repository will no longer work" ✓ [119] |
| Disabling a secret apart from destroying it (plan 15): an archived secret keeps its sealed value | Vault "uses soft deletes to make data inaccessible while allowing data recovery" ✓ [120]; Google: "Destroying a secret version is a permanent action", so "try disabling it first" ✓ [121]. Destroying a value is on the README's list, as GDPR's storage limitation, personal data "kept in a form which permits identification of data subjects for no longer than is necessary" ✓ [123], doesn't fit a value kept for ever |
| Archive and Publish take one lock of their own (plan 15) | PostgreSQL: advisory locks "can be useful for locking strategies that are an awkward fit for the MVCC model", and transaction-level ones "are automatically released at the end of the transaction, and there is no explicit unlock operation" ✓ [124] |
| One fieldset makes a read-only panel, a tab a `div` inside it (plan 15) | HTML: `disabled` on a fieldset "causes all the form control descendants of the fieldset element" to be disabled ✓ [125]; Base UI's `nativeButton`: "Set to `false` if the rendered element is not a button (for example, `<div>`)" ✓ [126] |
| A workflow's changes are kept for good, active until dealt with or dismissed (plan 16, 2026-11-12) | Dependabot's split: an alert is dismissed with "a reason", or `fixed` by GitHub itself, as a person can set only `dismissed` or `open` ✓ [128][129] |
| What a field is for is a hint behind ⓘ beside its label, a line or two, rather than a sentence under it; a hint is a popover that opens on hover or a press (plan 13, 2026-11-02) | Base UI: "Popups that open when hovering an info icon should use Popover with the openOnHover prop on the trigger instead of a tooltip", as "Tooltips don't work well with touch input" and "are disabled on touch devices"; and "If the description is important to understanding the element, don't hide it behind a tooltip" ✓ [89], so a problem stays under its field |
| A marked value is masked in what a run keeps, never in what it answers (plan 17, 2026-11-18) | Apigee's masks hide data "in trace and debug sessions", and "Data masking does not affect the data that gets sent to targets or client applications" ✓ [133] |
| A mask hides all of a value, or keeps its start, its end or both, and always hides at least half (plan 17) | Datadog's partial redaction "will redact the first n or last n characters" ✓ [134][135]; card rules allow "no more than the BIN and last four digits of the PAN" ✓ [136], so the half is stricter; OWASP lists "government identifiers" among what logs should have "removed, masked, sanitized, hashed, or encrypted" ✓ [137] |
| QA's tests run live against each environment's own APIs, one Conduit per environment (plan 18, 2026-11-23) | Apigee: "Develop and test your API proxies in your Apigee development environments, and then deploy them to Apigee integration test and production environments" ✓ [138] |
| QA's suite lives beside the workflow, not in a revision (plan 18) | Postman keeps requests and checks in a collection, and an environment, "a set of one or more variables", picks "a test server or a production server" ✓ [139] |
| A check is a path, a matcher and a value: equals, contains, exists, below, above, or JSONata (plan 18) | Postman's checks: `to.eql("Jane")`, `to.include("goods")`, `to.have.property('a')` and `responseTime).to.be.below(200)` ✓ [140] |

## Contested: kept anyway, revisit if it hurts

| Rule | The other view | Why we keep it |
|---|---|---|
| One-line commits | git's docs and cbea.ms want a body that explains the why [25] | the why goes in the subject as a clause; longer reasoning goes in the plan |
| Coverage floors | coverage targets get gamed [26] | floors only on pure-logic packages, and they only ratchet up |
| React Router | TanStack Router has stronger type safety | familiar; few routes |
| Context files at all | ICLR 2026 paper: no significant gain, >20% more cost ✓ [27] | keep CLAUDE.md minimal; the substance lives in docs read on demand |
| gnata | created 2026-03-10 ✓, ported with AI, pre-1.0, breaking changes in 0.6.0 ✓ | the alternatives are stale (blues/jsonata-go targets JSONata 1.5.4). Pin it exact, wrap it, golden-test it |
| No Redis in v1 | the spec lists it | nothing in v1 needs it; agreed as D7 |
| nginx's stable branch | nginx recommends mainline: "This version is recommended for production unless your organization has strict requirements for stability" ✓ [86] | fewer changes. CI builds the images and tests nginx's config (`just images`, 2026-11-01), so following mainline is dropping one ignore rule in `dependabot.yml` |
| History kept for good (plan 16, your call, 2026-11-05) | GitHub keeps notifications marked Done "for 3 months" ✓ [130]; Stripe's events can be retrieved "for 30 days" ✓ [131]; Kubernetes keeps events an hour, `--event-ttl` defaulting to `1h0m0s` ✓ [132] | an audit trail is the point, and the rows are small; a retention rule can come with accounts if it must |
| Every copy of a marked value is masked, wherever it shows up in a run (plan 17, your call, 2026-11-18) | Apigee masks a field only where a JSONPath names it: "Using JSONPath, you identify JSON properties to be filtered from request or response message payloads" ✓ [133] | an ID from the input goes on into URLs, bodies and other steps' responses; masking it only where it's named would keep every copy |
| Only what nothing live uses is archived (plan 15, 2026-11-06) | Stripe archives what's still in use: a price's `active` is "Whether the price can be used for new purchases" ✓ [127], so what uses it goes on | your call: archived means retired, so nothing runs on it, and the refusal names what's left to do |
| Upstreams only: Publish refuses an HTTP step with a request of its own (plan 07, 2026-11-03) | every tool checked keeps a generic HTTP step beside its catalog: n8n's HTTP Request node "allows you to make HTTP requests to query data from any app or service with a REST API" ✓ [105]; Logic Apps: "To call an endpoint from anywhere else in your workflow, add the built-in action named HTTP" ✓ [106]; Step Functions' HTTP Task holds its URL and method itself, and shares only the credentials, through a connection that "helps you avoid hard-coding secrets, such as API keys, into your state machine definition" ✓ [107] | your call: every call, and how it's handled, in one place. Their catalogs are the vendor's, so a generic step is the only way to an API they lack; ours is the user's, and Add HTTP step makes an upstream from a call |
| 508 for a loop (plan 06) | none of the gateways checked uses it: Fastly answers 503, Envoy 502, Tyk 500; RFC 5842 defines it for WebDAV's "Depth: infinity" ✓ [101] | it's the registered code named for a loop, and a 503 asks for a retry that never helps one (your call, with plan 06, 2026-11-02) |
| Lists of looks to avoid are review questions, not rules (design.md) | the design skill design.md started from [37] treats its list as rules | a list everyone follows becomes a template of its own (decided 2026-10-28) |

## gnata facts (checked ✓)

- MIT. v0.6.2 tagged 2026-10-18. 255 stars and 0 open issues on 2026-10-19.
- Reports 0 failures and 0 skips on the jsonata-js 2.2.2 test suite. Its
  README gives 1,778 cases in one place and 1,704 in another.
- Guardrails are opt-in: `WithTimeout`, `WithStack`, `WithSequence`. Always
  set them, since expressions are user-written.
- Regex is RE2, so lookahead, lookbehind and backreferences are
  unsupported. Numbers are float64 unless `WithDecimalPrecision` is set.
- Builds to WASM (~1.2–1.4 MB compressed) if browser-side evaluation is
  ever needed.
- jsonata-js 2.2.1 fixed prototype pollution (PR #799) ✓. Any JS use pins
  ≥ 2.2.2.
- Measured in the learning repo (api-orchestration file 03):
  - Guardrails bound time and depth, not memory. A sequence limit of
    1,000,000 fired only after a 5.5 GB peak.
  - The same `stack` number means different limits in different
    implementations: at 50, gnata allowed 49 recursive calls and the others
    15.
  - The README's case counts (1,778 and 1,704) don't match the portable
    suite's 1,686 cases.
- Measured in plan 02: the sequence limit is checked after a mapping step
  has built its result, so it can't bound a cross product's memory, and a
  limit of 10,000 broke real mappings over a 100,000-item response. The
  limit is 100,000.

## Versions on 2026-10-19 ✓

Go 1.27.2 · golangci-lint 2.15.0 · gin 1.12.0 · pgx 5.11.0 · goose 3.29.0 ·
gnata 0.6.2 · oapi-codegen 2.8.0 · code.dny.dev/ssrf 0.3.0 · x/sync 0.24.0 ·
React 19.3.1 · Vite 8.3.4 · TypeScript 7.0.2 · typescript-eslint 8.71.2 ·
@xyflow/react 12.12.0 · TanStack Query 5.104.4 · React Router 8.4.0 ·
Zustand 5.0.15 · Tailwind 4.3.3 · Zod 4.6.7 · react-hook-form 7.90.0 ·
Vitest 5.0.5 · MSW 3.0.3 · Playwright 1.64.1 · ESLint 10.13.0 ·
Prettier 3.9.10 · pnpm 12.14.0 · openapi-typescript 7.13.0 ·
openapi-fetch 0.17.0 · shadcn 4.22.1

## Design (2026-10-28)

design.md began from a public design skill for coding agents [37], read at
commit ea10b21 and rewritten around the corrections made that day:
function before looks, a designer's questions before any drawing, options
shown rendered, and lists of looks to avoid kept as questions. Its floor is
WCAG 2.2, a W3C Recommendation of 12 December 2024 ✓ [38].

| Rule | Backed by |
|---|---|
| 4.5:1 for text; 3:1 for large text, controls and diagrams | WCAG 1.4.3 and 1.4.11, AA ✓ |
| Colour is never the only signal | 1.4.1, A ✓ |
| Focus visible and not hidden | 2.4.7 and 2.4.11, AA ✓ |
| Everything from the keyboard | 2.1.1, A ✓ |
| Or another view that does it all: page mode, for the canvas | conformance requirement 5.2.1 allows "a conforming alternate version", one that "provides all of the same information and functionality" and can be reached from the other ✓ |
| A way without dragging for anything dragged | 2.5.7, AA ✓: what's done by dragging "can be achieved by a single pointer without dragging". The way can be another control: one of WCAG's own examples "also has a menu alternative where users can select the person that should receive the gift from the menu" ✓ [59]. A click on a point opens its part, so React Flow's `connectOnClick`, `true` by default, is off, and then "users will need to drag the connection line to the target handle" ✓ [60]; Connect to, a list, is the way without |
| 24 px targets, or spaced apart | 2.5.8, AA ✓. React Flow's stylesheet draws handles 6 px wide ✓ |
| 320 px wide without sideways scrolling; the canvas exempt | 1.4.10, AA, and its exception for "parts of the content which require two-dimensional layout" ✓ |
| Motion off under `prefers-reduced-motion` | 2.3.3, AAA ✓; held although it's above AA |
| An upstream's parameters are rows under visible column names, Name and Sample, not a placeholder and an `aria-label` alone (plan 07) | 3.3.2, A ✓: "Labels or instructions are provided when content requires user input", and a label "is presented to all users whereas the name may be hidden and only exposed by assistive technology" ✓ [104] |
| What shows on hover can be dismissed, hovered and stays: a hint | 1.4.13, AA ✓: dismissed "without moving pointer hover or keyboard focus", and "the pointer can be moved over the additional content without the additional content disappearing" [90]. Escape closes a hint, and it stays while the pointer is over it, checked in Chromium (plan 13) |

## Links

1. https://go.dev/wiki/CodeReviewComments
2. https://go.dev/doc/modules/layout
3. https://go.dev/blog/routing-enhancements
4. https://go.dev/blog/slog
5. https://pkg.go.dev/golang.org/x/sync/errgroup
6. https://github.com/GoogleContainerTools/distroless
7. https://reactflow.dev/learn/advanced-use/performance
8. https://tanstack.com/query/latest/docs/framework/react/guides/does-this-replace-client-state
9. https://www.humanlayer.dev/blog/writing-a-good-claude-md
10. https://github.com/RecoLabs/gnata
11. https://docs.temporal.io/encyclopedia/retry-policies
12. https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dags.html
13. https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
14. https://pkg.go.dev/code.dny.dev/ssrf
15. https://code.claude.com/docs/en/memory
16. https://code.claude.com/docs/en/best-practices
17. https://ui.shadcn.com/docs/changelog
18. https://google.github.io/eng-practices/review/developer/small-cls.html
19. https://dora.dev/capabilities/trunk-based-development/
20. https://www.conventionalcommits.org/en/v1.0.0/
21. https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction
22. https://peter.bourgon.org/blog/2017/06/09/theory-of-modern-go.html
23. https://go.dev/doc/toolchain
24. https://tanstack.com/query/latest/docs/framework/react/guides/query-keys
25. https://cbea.ms/git-commit/
26. https://testing.googleblog.com/2020/08/code-coverage-best-practices.html
27. https://arxiv.org/abs/2602.11988
28. https://www.rfc-editor.org/rfc/rfc9457.html
29. https://github.com/jsonata-js/jsonata/security/advisories
30. https://docs.docker.com/build/building/best-practices/
31. https://github.com/nginx/docker-nginx-unprivileged
32. https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html
33. https://nginx.org/en/docs/http/ngx_http_headers_module.html
34. https://docs.github.com/en/actions/reference/security/secure-use
35. https://github.com/golangci/golangci-lint/tree/main/docs/content/docs/welcome/install
36. https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference
37. https://github.com/anthropics/claude-plugins-official/tree/ea10b213686c90bb1984b2016937310e05336cf3/plugins/frontend-design
38. https://www.w3.org/TR/WCAG22/
39. https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html
40. https://docs.n8n.io/flow-logic/merging/
41. https://aws.amazon.com/blogs/compute/simplifying-developer-experience-with-variables-and-jsonata-in-aws-step-functions/
42. https://docs.n8n.io/data/data-mocking/
43. https://learning.postman.com/docs/sending-requests/response-data/examples/
44. https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
45. https://docs.n8n.io/data/data-mapping/data-mapping-ui/
46. https://docs.n8n.io/data/data-pinning/
47. https://help.zapier.com/hc/en-us/articles/8496310366093
48. https://academy-content.make.com/courses/make-foundation-scenarios/06-introduction-to-mapping
49. https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/
50. https://docs.n8n.io/workflows/components/nodes/
51. https://apps.make.com/http
52. https://docs.aws.amazon.com/step-functions/latest/dg/call-https-apis.html
53. https://learn.microsoft.com/azure/logic-apps/logic-apps-exception-handling
54. https://argo-workflows.readthedocs.io/en/latest/enhanced-depends-logic/
55. https://help.make.com/filtering
56. https://docs.aws.amazon.com/step-functions/latest/dg/data-transform.html
57. https://docs.camunda.io/docs/components/concepts/variables/
58. https://www.enterpriseintegrationpatterns.com/patterns/messaging/PipesAndFilters.html
59. https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html
60. https://reactflow.dev/api-reference/react-flow
61. https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.respondtowebhook/
62. https://learn.microsoft.com/en-us/azure/connectors/connectors-native-reqres
63. https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-integration-settings-integration-response.html
64. https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html
65. https://docs.aws.amazon.com/step-functions/latest/dg/state-choice.html
66. https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.switch/
67. https://api-security.owasp.org/editions/2023/en/0xa3-broken-object-property-level-authorization
68. https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6
69. https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dags.html
70. https://docs.camunda.io/docs/components/modeler/bpmn/parallel-gateways/
71. https://docs.camunda.io/docs/components/modeler/bpmn/inclusive-gateways/
72. https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html
73. https://docs.aws.amazon.com/step-functions/latest/dg/transforming-data.html
74. https://docs.n8n.io/flow-logic/error-handling/
75. https://help.make.com/Overview-of-error-handling
76. https://spec.openapis.org/oas/v3.1.0#responses-object
77. https://api-security.owasp.org/editions/2023/en/0xa8-security-misconfiguration
78. https://help.make.com/if-else-and-merge
79. https://en.wikipedia.org/wiki/Static_single-assignment_form
80. https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.merge/
81. https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.switch/
82. https://nginx.org/en/CHANGES
83. https://www.rfc-editor.org/rfc/rfc9110#section-13.1.1
84. https://github.com/nodejs/node/blob/main/doc/contributing/distribution.md
85. https://github.com/nodejs/corepack#readme
86. https://docs.nginx.com/nginx/admin-guide/installing-nginx/installing-nginx-open-source/
87. https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
88. https://pages.nist.gov/800-63-4/sp800-63b.html
89. https://base-ui.com/react/components/tooltip
90. https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html
91. https://www.nngroup.com/articles/onboarding-tutorials/
92. https://docs.aws.amazon.com/step-functions/latest/dg/state-choice.html
93. https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html
94. https://flowfuse.com/node-red/core-nodes/link/
95. https://developers.cloudflare.com/workers/observability/errors/
96. https://docs.aws.amazon.com/lambda/latest/dg/invocation-recursion.html
97. https://learn.microsoft.com/en-us/dotnet/api/microsoft.xrm.sdk.iexecutioncontext.depth
98. https://www.w3.org/TR/trace-context/
99. https://www.rfc-editor.org/rfc/rfc8586
100. https://sre.google/sre-book/addressing-cascading-failures/
101. https://www.rfc-editor.org/rfc/rfc5842
102. https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#concept-fe-disabled
103. https://playwright.dev/docs/api/class-page#page-get-by-role
104. https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html
105. https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/
106. https://learn.microsoft.com/en-us/azure/connectors/connectors-native-http
107. https://docs.aws.amazon.com/step-functions/latest/dg/call-https-apis.html
108. https://help.figma.com/hc/en-us/articles/360038665934
109. https://www.w3.org/WAI/WCAG22/Techniques/general/G201
110. https://tanstack.com/query/latest/docs/framework/react/guides/window-focus-refetching
111. https://docs.github.com/en/actions/concepts/security/secrets
112. https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html
113. https://docs.stripe.com/keys
114. https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
115. https://base-ui.com/react/components/dialog
116. https://github.blog/engineering/platform-security/behind-githubs-new-authentication-token-formats/
117. https://www.rfc-editor.org/rfc/rfc6750.html#section-3
118. https://docs.github.com/en/repositories/archiving-a-github-repository/archiving-repositories
119. https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository
120. https://developer.hashicorp.com/vault/docs/secrets/kv/kv-v2
121. https://docs.cloud.google.com/secret-manager/docs/destroy-secret-version
122. https://brandur.org/soft-deletion
123. https://gdpr-info.eu/art-5-gdpr/
124. https://www.postgresql.org/docs/current/explicit-locking.html
125. https://html.spec.whatwg.org/multipage/form-elements.html#the-fieldset-element
126. https://base-ui.com/react/components/tabs
127. https://docs.stripe.com/api/prices/update
128. https://docs.github.com/en/code-security/dependabot/dependabot-alerts/viewing-and-updating-dependabot-alerts
129. https://docs.github.com/en/rest/dependabot/alerts
130. https://docs.github.com/en/subscriptions-and-notifications/how-tos/viewing-and-triaging-notifications/managing-notifications-from-your-inbox
131. https://docs.stripe.com/api/events
132. https://kubernetes.io/docs/reference/command-line-tools-reference/kube-apiserver/
133. https://docs.cloud.google.com/apigee/docs/api-platform/security/data-masking
134. https://docs.datadoghq.com/security/sensitive_data_scanner/
135. https://www.datadoghq.com/blog/sds-dlp-for-financial-service-companies/
136. https://pcisecuritystandards.org/faq/articles/Frequently_Asked_Question/how-can-an-entity-meet-pci-dss-requirements-for-pan-masking-and-truncation-if-it-has-migrated-to-8-digit-bins
137. https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
138. https://docs.cloud.google.com/apigee/docs/api-platform/fundamentals/environments-overview
139. https://learning.postman.com/docs/sending-requests/variables/managing-environments/
140. https://learning.postman.com/docs/tests-and-scripts/write-scripts/test-examples/

Also used while designing the engine: Windmill OpenFlow
(https://www.windmill.dev/docs/openflow), Kestra outputs
(https://kestra.io/docs/workflow-components/outputs), n8n execution order
(https://docs.n8n.io/flow-logic/execution-order/), the Idempotency-Key draft
(https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header),
DBOS Transact Go (https://github.com/dbos-inc/dbos-transact-golang).
