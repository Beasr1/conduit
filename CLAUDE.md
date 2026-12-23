# Conduit

No-code API orchestration. Users compose upstream API calls into a DAG,
using a graph editor or a page-by-page builder, and map data between steps
with JSONata. A Go engine runs it, fanning out in parallel.

**Status: plans 12, 13, 14, 15 and 16 are built, on plan 04's graph
editor: Publish waits until every way a run can go reaches an answer and
every step's failures are decided, every error is answered in one shape,
the response picks its answer top to bottom, and the editor says only what
a field is, with a short tour and one-line hints. Plan 06's loop guard is
built too: a workflow calling itself is refused after 8 hops. Plan 07's
upstreams are built (2026-11-04): a library of them, each save that
changes something a version that never changes, which a step uses at a
pinned version, showing only what it keeps and opening the upstream, which
is changed on its own page; Publish takes only steps that use one, and a
published workflow is one too. Plan 06's constants are built too: named values every
expression reads as `$const.name`, sealed at rest, changed in one place for
every run from then on, a secret one masked in what runs keep and answer.
Plan 07's caller keys are built (2026-11-05): `/serve` takes only a key
of its workflow, one per caller, shown once, rotated with an expiry or
revoked. Plan 15 is built (2026-11-07): nothing is deleted; a workflow, an
upstream or a constant nothing live uses is archived, read-only, its name
kept, and restored. Plan 16 is built (2026-11-12): each workflow has a
changes list, what happens to what it uses, active until it's dealt with
or dismissed, and kept for good. Plan 17 is built (2026-11-18): a value
marked on an upstream's parameter or response field, or on a workflow's
input field, is kept as stars wherever a run keeps it, all of it or with
its start, its end or both kept, and answered as it is. Plan 18 is built
(2026-12-03): QA's tests sit beside each workflow, each an input and
checks on the answer, run live on a revision as real runs and kept, and
Publish needs the revision's last whole suite run passed. Plan 10 is built
(2026-12-22): every JSONata field, and every `{{ }}` template, is a code
editor, highlighted, completed and marked where it's wrong as it's typed.**
The web app signs in with a session cookie, which sign-out or 30 minutes
unused ends, lists workflows and creates them, and edits, checks, saves
and publishes one in graph mode, previewing what each step reads and sends
over sample data, branching on the status a step gets back, and running it
with an input, followed live on the canvas. A step is drawn as its request
and a block per response, and a click opens that part, under two rows of
tabs. Each answer on the response card takes lines from any number of
steps, and a run gives the first answer, top to bottom, that one reached;
Publish finds a line an answer above always beats. Every run is in a W3C
trace, its caller's or its own, and its calls carry it on; a call 8 hops
in, a workflow calling itself, is refused, and one workflow may have a
quarter of the server's runs at once (plan 06). A line from a step's
Unhandled into an answer is drawn only while picked, and the Unhandled
names the answer. A transform's cases are its exits, a tab each with its
condition, JSONata and status: the first that holds answers as an HTTP
step does, down its own lines, and none holding fails the step into its
Unhandled. A step's Unhandled block takes its failures, giving a body you
write if you write one, and the run goes on down its line; or the step
fails the run, as chosen. The error body, problem details unless you write
one, answers a run that gives none, and an answer passing an error on. An
HTTP step runs only when every line into it is taken; a transform waits
for them all too, and runs if every line marked required came and, with
none marked, any did, its expression making its value from what did. Its
preview is a run by each line into it, over what those runs read, merged,
and every Input tags a step a run may come without, or that may answer
more than one way. A run records the lines each step's answer took. An
Upstreams page beside Workflows is the library: an upstream is one API
call and how it's handled, with parameters its request reads. A step that
uses one gives the parameters values, its request and responses the
upstream's version's, read but not changed there, is offered a newer
version, and opens the upstream in a new tab, where its next version is
saved. Add HTTP step makes a new
upstream from a call and its samples, one input object and each response
it can give; a step with a request of its own, from before,
still runs, Publish refuses it, and Save as upstream moves it to the
library. A step can use a published workflow instead, at the revision
served: it gives the workflow's input fields values, its responses the
workflow's answers, previewed by the workflow's own preview, and it runs
as a run of its own, linked to its caller, a hop further in its trace. A
workflow can't use itself, directly or through others. A Constants
page beside them holds named values, plain or secret, which every
expression reads as `$const.name` and a field offers by name: a run reads
each as it is when the run starts, a preview a secret's stand-in, and what
a run keeps or answers has every exact copy of a secret masked,
`[secret crm_token]`. The
editor's Keys panel makes a workflow's caller keys, one per caller, each
shown once to copy; rotating one gives its caller a new key and the old
one an expiry, now, an hour, a day or 7 days, revoking stops one at once,
neither deletes it, and a served run names the key it came with. Each
list has what's archived on a tab beside it. Archive is refused while a
live revision or version reaches the thing, through what it pins, naming
them; archiving a workflow revokes its keys; what's archived opens
read-only with Restore; and using one is a problem, so a draft saves and
a revision that reaches one neither runs nor publishes. A Changes button
in the editor opens the workflow's list: a constant it reads changed, a
newer version of an upstream or revision of a workflow it uses, a key
made, rotated or revoked, the workflow archived or restored. Each is
recorded in the transaction that makes it, and none holds a constant's
value. A newer version stays active until a save takes it up, a rotation
until the old key stops, a constant's change until it's dismissed, and the
workflow list counts each workflow's active ones. An upstream's page
marks a parameter, or a field of its responses, to be masked, and
Workflow settings a field of the input: a run keeps every copy of a
marked value as stars, `***********5671`, at least half of it hidden, by
the upstream's newest version's marks whichever version a step pins, and
answers it as it is. A Tests button opens the workflow's tests, QA's
suite: each an input a caller sends and checks on what comes back, its
status, a header, its body or how long it took, as a row or JSONata. Run
suite runs them one after another on the revision open, saving first,
each as `/serve` would, calling the APIs for real, as a run of its own;
each check says what it found, and the run opens on the canvas. A test
changes without a revision, and Publish refuses a revision whose last
whole suite run didn't pass every test as it stands now. Every JSONata
field, and the `{{ }}` in a URL, a header's or a query's value, is a
CodeMirror editor on a language package of our own: it offers the fields
of what the expression reads, `$const`'s names and the functions, and
marks a syntax error where it is, splitting a template where the server
does; Tab leaves it. What was built, and why, is in
docs/plans/04-graph-editor.md, 12-strengthening.md, 13-minimal-editor.md,
14-the-response-picks.md, 06-hardening.md, 07-tests-and-catalogue.md,
15-archive.md, 16-changes.md, 17-masked-fields.md,
18-workflow-tests.md and 10-jsonata-editing.md; the bigger picture
is docs/plans/README.md.

## Read before working

- docs/working-style/how-i-like-to-work.md: how we work. Binding.
- docs/working-style/go.md, web.md, design.md, repo.md: read the one for
  the area you touch. design.md is for anything a user sees.
- docs/plans/: what's being built, the decisions, current status.

## Hard rules

- Question my decisions at every level: chat, these docs, my habits. When
  best practice disagrees, say so before acting, with a source. I decide.
- Never `git commit` or `git push`. I commit. When I ask, stage the changes
  and suggest a one-line conventional commit message, with no
  Co-Authored-By trailer.
- Stage by file name only. Never `git add -A`, `-u` or `.`.
- Never say a check passed unless it ran in this session. Say what ran.
- Ambiguous spec: use AskUserQuestion with 2–4 options, recommended first.
- Keep it simple. No speculative abstractions. No new dependency without a
  one-sentence reason. No mocks for things that run locally.
- Never run Python, not even a one-off script or `python3 -c`. Use Go,
  Node or shell tools.
- In replies, write file references as plain `path/to/file.go:42`, not
  markdown links.
- Committed files never say where a pattern came from: no other repos,
  companies or people. Local-only references live in CLAUDE.local.md
  (gitignored).

## Layout

- `server/`: Go module. `cmd/conduit`, plus `internal/` packages `config`,
  `workflow`, `engine`, `transform`, `upstream`, `trace`, `store`, `runner`
  and `httpapi`; `migrations/` holds the goose SQL.
- `web/`: React app. `web/packages/codemirror-lang-jsonata` is the JSONata
  language package its expression fields use (plan 10): a git submodule of
  its own repo, and a pnpm workspace project.
- `schema/openapi.yaml`: source of truth for API types on both sides.
- `schema/workflow.yaml`: the workflow definition; the Go types in
  `internal/workflow` are generated from it.
- `docker/`: a directory per service (`postgres`, `server`, `web`) with its
  compose file, and its Dockerfile when we build one. `docker/compose.yaml`
  includes them all.
- `docs/`: plans and working style.

## Commands

```
just                list recipes
just setup          create .env; check out the submodule; install the pinned golangci-lint and corepack (.tools/bin), web dependencies, the JSONata package built, and Chromium
just db-up          Postgres on 127.0.0.1:5432; db-reset deletes it and starts afresh
just migrate        apply migrations; `just migrate status` lists them
just dev            Postgres, the server, the web app and the test upstream together; Ctrl-C stops them
just dev-server     API server on http://127.0.0.1:8080, after db-up and migrate
just dev-web        web app on http://127.0.0.1:5173; /api is proxied to the server
just upstream       the test upstream on http://127.0.0.1:8090, to try runs against
just seed           while just dev runs, fill a fresh database with a showcase of every feature, through the API (web/scripts/seed.ts)
just check          the gate: format, lint, race tests, coverage floors, typecheck, the browser test on a build, stale generated code
just e2e            the browser tests: plan 04's Done flow, plan 06's constants, plan 07's library and caller keys, plan 15's archive, plan 16's changes, plan 17's masks, plan 18's tests, plan 10's fields, just seed's showcase, in Chromium, against their own database, server and test upstream
just fmt            apply formatting: gofumpt + goimports, Prettier
just test           Go and web tests
just gen            regenerate the HTTP layer, the workflow types and web/src/gen from schema/
just hooks-install  pre-push hook that runs just check
just up / down      everything in Docker behind nginx on http://127.0.0.1:8088
just images         build the Docker images without starting them, and test nginx's config
```

CI (`.github/workflows/ci.yml`) runs `just setup` and `just check`, and
`just images` as a job of its own.

## Gotchas

- Generated code (`server/internal/httpapi/gen`,
  `server/internal/workflow/definition.gen.go`, `web/src/gen`) is never
  edited by hand. Change `schema/` and run `just gen`.
- Settings are in two gitignored files, each loaded only where it's needed:
  `.env` for setup (compose's passwords, the tests' database URLs) and
  `server/.env` for the server. `just setup` makes both from their
  `.env.example`, and adds a random `CONDUIT_CONSTANTS_KEY` to
  `server/.env` when it has none: it seals constants' values, so losing it
  loses them. Store and HTTP tests need Postgres: `just test` and
  `just check` start it.
- `just dev` lets its server call private networks and port 8090, so runs
  reach the test upstream. `just up` is as production is: runs there reach
  only public addresses on 80 and 443.
- One server per database. At startup a server marks every run still
  running as failed (D8), so `just dev` and `just up`, which share the
  compose Postgres, shouldn't run at once, and a deploy must stop the old
  server before starting the new one.
- Coverage floors live in the justfile. Raise one when coverage rises;
  never lower one to get `just check` passing.
- The browser test (`just e2e`) runs on ports 14173, 18080 and 18090,
  against a database of its own, `conduit_e2e`, made afresh each time, so
  it runs beside `just dev`; Playwright starts and stops the pieces. A
  `.spec.ts` in `web/e2e` is Playwright's, and Vitest skips it.
- All outbound HTTP goes through `internal/upstream`, which applies the
  SSRF guard, timeouts and size caps, and passes the run's W3C trace on,
  one hop further. Never use `http.DefaultClient`.
- `/serve` takes only a caller key of its workflow, never the API token or
  a session, and every refusal is the same 401 (plan 07). A script or test
  makes one with `POST /v1/workflows/{id}/keys` (`keyFor` in the Go and
  browser tests).
- A call 8 hops into a trace is refused with 508, and a workflow may have
  a quarter of `CONDUIT_MAX_RUNS` in progress (plan 06). A test that
  starts many runs of one workflow needs a cap that allows them.
- JSONata is untrusted user code. Evaluate it only through
  `internal/transform`, with guardrails on.
- Everything the UI does goes through `schema/openapi.yaml`; no UI-only
  logic. Future agents (plan 08) use the same API.
- TypeScript stays on 6.0.x until typescript-eslint supports 7.
- npm packages younger than a day are refused (pnpm's release-age guard,
  `minimumReleaseAge` in `web/pnpm-workspace.yaml`). It's set explicitly
  because pnpm's own default isn't strict and let exact pins through. Pick
  a slightly older version; don't turn the guard off.
- Safari can't sign in over plain http. WebKit drops `Secure` cookies on
  `127.0.0.1` and `localhost` alike, so use Chrome or Firefox with
  `just dev` and `just up`; Safari works over https (plan 04, answer 8).
- A web test fails on any console warning or error it logs
  (`web/src/test/console.ts`). Fix the cause; don't silence the console.
- Nothing a user makes is deleted, and a change to something archived is
  409 `archived`. A new way to change a workflow, an upstream or a constant
  checks it, in its transaction (plan 15). Publish and Archive share one
  advisory lock, and Publish's check runs inside it on one connection.
- A change to what a workflow uses is recorded where it's made, in the
  same transaction, by `record` in `internal/store/changes.go`, and put on
  the list of each workflow it touches (plan 16). A new way to change a
  constant, an upstream, a published revision or a key records it there.
- A run masks every copy of a marked value in what it keeps (plan 17),
  through its masker (`internal/runner/mask.go`), which grows as the run
  meets marked values. A new place a run keeps something masks it with
  `json` or `text`; what it answers takes `answer`, secrets only.
- A workflow with tests publishes only once the revision's latest whole
  suite run passed every test as it stands (plan 18). A test that
  publishes one with tests runs the suite first (`runSuite` in the Go
  tests).
- An expression field, and a template's (a URL, a header's or a query
  parameter's value), is CodeMirror (plan 10), not an input, so
  `fireEvent.change` can't reach it: a web test types with `typeText` and
  reads with `valueOf` (`web/src/test/expression.ts`), and a read-only
  one has `contenteditable="false"`, not `:disabled`. A browser test's
  `fill` works, and reads it with `toHaveText`, not `toHaveValue`.
- The JSONata package is a submodule, built by `pnpm build:packages`, which
  `just setup` and the web image run. A change to it is committed in its
  own repo, then its new commit here. CI checks it out from beside this
  repo on GitHub (`../codemirror-lang-jsonata.git`), so it has to be
  pushed there first. Run its tests from `web/`, `corepack pnpm --filter
  codemirror-lang-jsonata test`: pnpm run inside it takes it for a
  workspace of its own and installs a second CodeMirror, and every editor
  then fails with "multiple instances of @codemirror/state". `rm -rf` its
  `node_modules` and install in `web/` again to undo that.
- The theme is one `@import` in `web/src/index.css`, sage, orchid or
  cobalt, each a file in `web/src/themes/` setting the same roles (plan
  11). Tailwind 4 has no `tailwind.config.js`; its config is that CSS. A
  new colour role goes in all three, light and dark, measured against the
  floor. The type scale is four sizes in `index.css`'s `@theme`, with
  Tailwind's others taken out, so `text-lg` or `font-bold` is a class lint
  refuses; code is `font-mono text-xs` (web.md). A padding, margin or gap
  is `1`, `2`, `3`, `4` or `6`, which lint holds outside `components/ui`.
- style-mod, CodeMirror's style sheets, is patched (`web/patches/`) to
  give its `<style>` the page's nonce through `.nonce`, so the nonce never
  shows in the markup (plan 10). A CodeMirror update that brings another
  style-mod fails `pnpm install` until the patch is dropped, if style-mod
  now does the same, or made again with `pnpm patch`.
- A script's click reaches a disabled button, which a person's doesn't, so
  jsdom can't show a disabled control stays shut; `just e2e` can.
- The page's CSP (nginx) refuses inline styles and eval, and jsdom has no
  CSP, so a violation shows only in a browser through `just up`. A rule a
  Base UI part would inject as `<style>` goes in `web/src/index.css`
  (web.md). Fonts are never inlined as `data:` URIs, which `font-src`
  refuses (`web/vite.config.ts`).
