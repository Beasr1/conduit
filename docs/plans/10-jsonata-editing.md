# 10. JSONata editing

Proposed and answered 2026-12-19, **built** 2026-12-22. The queue's item 6, and the roadmap's
plan 10: the expression fields become a code editor for JSONata,
CodeMirror 6, in place of the textareas plan 04 left (its answer 3,
2026-10-28).

## Goal

Someone writing a mapping or a check sees what they're typing as JSONata,
is offered the fields and functions there are, and is told where an
expression is broken as they type, not only once it's saved.

## The loop it serves

A config engineer joins two APIs:
1. opens a step, sees what it reads (its Reads, from the preview), and
   types `nodes.customer.body.` looking for the field;
2. writes a mapping three levels deep, `$merge([nodes.profile.body, {…}])`,
   and loses a bracket;
3. reads the preview's value, changes a name, reads it again;
4. comes back a week later to a twelve-line expression someone else wrote.

QA writes a JSONata check, `body.orders[total > 50]`, in the Tests panel
the same way.

## What's wrong today

- **A plain textarea.** No colour, no bracket matching, and a lost
  bracket shows only as the server's `S0203 at token "EOF"` under the
  field, a moment after typing.
- **Names are typed from memory.** The Reads panel inserts a path on a
  click, but typing gets no help, and a misspelt field reads as nothing
  rather than failing.
- **A function that doesn't exist compiles**: `$nosuch(1)` is no problem
  until it runs (checked 2026-12-19 against gnata 0.6.2).
- The five fields that edit JSONata, Expression, Request body, Condition,
  Unhandled body and Error body, are one component, `MappingField`
  (`web/src/features/editor/components/mapping-field.tsx`, its TODO for
  this plan), plus the cases' fields, the step's parameter mappings, the
  `{{ }}` templates in a URL, a header or a query, and a test's JSONata
  check.

## Facts checked (2026-12-19)

| What the 2026-10-28 call assumed | What's there |
|---|---|
| Start from gnata-sqlite's MIT grammar | No project of that name turns up, by name or otherwise ✓. The one JSONata package for CodeMirror 6 is `@jsonhero/codemirror-lang-jsonata`: one version, 0.1.0, published 2022-04-29, MIT, built on Lezer (its dependencies), "an early language plugin" ✓ [1] |
| Inline errors from the server | gnata's `JSONataError` is `Code`, `Token`, `Value` and `Message`, with no position, though its lexer and parser keep a byte offset (`internal/lexer/token.go:70`, `internal/parser/ast.go:11`, gnata 0.6.2) ✓. The server can say what's wrong and near which token, not where |
| CodeMirror fits the page's CSP | CodeMirror loads its CSS through style-mod (4.1.5), which on a page always injects a `<style>` element, and constructed stylesheets only in a shadow root: `if (!root.head && root.adoptedStyleSheets && win.CSSStyleSheet)` ✓ [2]. Its only answer for a CSP is a nonce on that element, `EditorView.cspNonce` (6.17.0) ✓ [3]. nginx's CSP refuses inline styles and sends no nonce, so as it stands CodeMirror's styles would be refused through `just up` |
| — | gnata ships `gnata-js`, "Browser JSONata via gnata WASM for backend parity", MIT (`npm/package.json`, 0.6.2) ✓: the server's own parser, in the browser, if parity ever needs it |
| — | CodeMirror 6 with JSON is about 96 kB gzip (plan 04, phase A) |

## Decided with you (2026-12-19)

- **A fork of CodeMirror's language template, in its own repo.**
  CodeMirror "is set up as a collection of separate modules", and
  "Language support in CodeMirror takes the form of specific packages" ✓
  [4][5], so a language needs no change to CodeMirror. Its template,
  `lang-example` (MIT), is the starting point it names: "It may be useful
  to start from that when building your own package" ✓ [5]. Cloned with
  its history into `~/code/extra/codemirror-lang-jsonata`, a diff against
  the template's last commit shows every change we made. You push it;
  Conduit pins a commit of it until it's published under your npm scope.
  Forking CodeMirror itself, or a folder in this repo, were the others.
- **Our own Lezer grammar**, tested against gnata's expressions, so it
  parses what the server parses. `@jsonhero`'s 0.1.0 was the other.
- **A fresh nonce per page.** nginx puts `$request_id`, "unique request
  identifier generated from 16 random bytes" ✓ [6], into the page's CSP as
  `style-src 'nonce-…'` and into the page, and CodeMirror tags its
  `<style>` with it. Inline styles stay refused for everything else. A
  shadow root per editor, or allowing inline styles, were the others.
- **The grammar marks a syntax error where it is**, as it's typed; the
  server's problems stay under the field. Positions added to gnata's
  errors upstream were the other.

## The questions, as asked

1. **Where the package lives.** The 2026-10-28 call was its own repo,
   published under your npm scope. repo.md's rule is to move shared code
   out "when a second consumer of shared TypeScript code" appears, and
   there's one consumer. Published, each version is also refused for a
   day by pnpm's release-age guard, and publishing to npm is outward.
2. **The grammar.** With no gnata-sqlite: our own Lezer grammar, tested
   against gnata's own expressions, or `@jsonhero`'s 0.1.0 as the start.
3. **The CSP.** A nonce per response from nginx, handed to CodeMirror; a
   shadow root per editor, so its styles are constructed sheets, if the
   browser lets those past the CSP (to be shown through `just up`); or
   allowing inline styles.
4. **Where an error is shown.** Our grammar finds a syntax error where it
   is, in the browser; the server's problems stay under the field. Or
   positions added to gnata's errors, upstream, so the server says where.

## Decided while drafting, yours to overrule

- **Completion from what the step can read**: `input.` from the sample
  input and the input schema, `nodes.<id>.body` from the preview's Reads,
  `$const.` from the constants, and `$` functions from gnata's list. In a
  step that uses an upstream, the template fields complete the
  parameters.
- **Tab leaves the field.** CodeMirror can take Tab for indenting, which
  would trap the keyboard (WCAG 2.1.2); indenting is on Mod-] and Mod-[.
- **Formatting comes after**, once you've written down what "your style"
  is. The JSON fields keep their Format button.
- **One component for every expression field**, `MappingField` and the
  rest moved onto it, so a fix lands once; a test helper types into it,
  as `fireEvent.change` can't reach CodeMirror's content.

## Steps

- [x] **A. A spike through `just up`**: CodeMirror in one field, light
  and dark, under the page's CSP, by the answer to question 3; its size
  measured. Nothing merged until it passes.
- [x] **B. The language package**, by your answer to question 1:
  - the grammar, with highlighting and bracket matching;
  - completion sources the editor fills in;
  - a syntax error placed where it is.
- [x] **C. The editor**: `MappingField` on CodeMirror, then the cases,
  the parameter mappings, the templates (JSONata inside `{{ }}` in
  text), and a test's JSONata check; the test helper; read-only when
  archived.
- [x] **D. The rest**: the browser tests, mutation checks, docs, the
  learning chapter, and a walk through nginx, light and dark, desktop and
  phone.

## The spike (2026-12-19)

CodeMirror (`@codemirror/view` 6.44.3, `@codemirror/state` 6.7.6) under
the Expression field, in an image of the web app run beside the stack and
joined to its network, through nginx's CSP, in Chromium, light and dark:

- nginx put one fresh `$request_id` in the CSP, `style-src 'self'
  'nonce-…'`, and in the page, `<meta name="csp-nonce">`, filled by
  `sub_filter` (the image has `--with-http_sub_module`, nginx 1.30.6);
  `sub_filter`'s replacement and a `map`'s value both take variables ✓ [7].
- CodeMirror's one `<style>` carried the page's nonce and applied:
  `.cm-editor` was `display: flex`, its 10 lines drawn.
- A `<style>` added without the nonce was refused, and that refusal was
  the only CSP message: inline styles stay refused for everything else.
- Size: view and state add 66.5 kB gzip, all to the chunk the editor and
  the upstream page share (`use-upstreams`, 42.6 to 109.1 kB). The sign-in
  page and the lists load none of it.
- Lines don't wrap by default; a field needs `EditorView.lineWrapping`.

Nothing of the spike was kept: the nonce, the `<meta>` and the dependency
land with step C, beside the field that needs them.

## Built so far (2026-12-19), step B

In `~/code/extra/codemirror-lang-jsonata`, on top of the template's
`dc8b339`:

- **The grammar's bar is gnata's.** Its corpus is every expression of
  gnata's copy of the JSONata test suite, 1,617, and 50 edge cases, each
  compiled by gnata 0.6.2 (`corpus/main.go`). The grammar marks none that
  gnata compiles, and every one gnata refuses for its syntax. It leaves
  unmarked what's refused for what an expression means, which a parser
  can't see: what follows a grouping, a predicate or a sort, the parent
  operator with nothing above it, a number out of range or as a step, a
  signature's types. Those are the server's problems, under the field.
- **Where it's more lenient than gnata**, named in its test: an expression
  of only a comment, which is no expression, as an empty field is; and a
  lambda with an empty body, which reads as a call of a field named
  `function` and a grouping, as `function` and `λ` name fields too.
- **Checked against gnata, not the reference's docs**, which differ: gnata
  takes a `\'` escape, a trailing comma in an array, an object, a call's
  arguments and a lambda's parameters, and a range anywhere, `1..5`.
- **A regex and division stay apart**: one precedence list for both let a
  regex win wherever a closing slash followed, as in `(a / b) / c`.
- **Completion asks the editor for a path's fields**, `fields(["nodes",
  "orders", "body"])`; inside a filter, the filtered items' path, with
  the steps before the filter, as a filter binds before a dot. Functions
  are gnata's 67, each with its signature, taken from its register.
- **Tooling**: pnpm with exact versions and the one-day release-age
  guard, as Conduit has; TypeScript 6.0.3, as Conduit pins it, since 7 is
  the new native compiler and wasn't tried with the template's rollup
  plugin. 55 tests: 43 trees, the
  two parity checks, completion and the syntax-error marks.
- Not pushed: it needs a GitHub repo of yours before Conduit's CI can
  pin it (step C).

## Built so far (2026-12-21), step C

- **The package is a submodule**, at `web/packages/codemirror-lang-jsonata`,
  its URL beside this repo's, `../codemirror-lang-jsonata.git` (your
  answer: a relative path, a submodule). `web/` is a pnpm workspace with it
  as `workspace:*`. pnpm doesn't run a workspace project's `prepare` on a
  frozen install, so `pnpm build:packages` builds it, in `just setup` and
  the web image; CI checks submodules out. The fork's own
  `pnpm-workspace.yaml` draws a warning inside this workspace, harmless as
  it holds the same two settings.
- **Every whole-expression field is `ExpressionEditor`**: the five that
  `MappingField` makes, a step's parameter mappings, a case's condition
  and body, and a test's JSONata check. A pick from the Reads tree goes
  where the cursor is, as before. Completion offers the fields in what the
  expression reads, at the path before a dot, `$const`'s names, and the
  functions; a test's check, what it reads, the last answer's body.
- **The nonce, as the spike had it**: nginx's `$request_id` in the page's
  CSP and its `<meta name="csp-nonce">`, read by `lib/csp.ts`.
- **Looks**: classHighlighter's classes styled in `index.css`, weight and
  the theme's greys only, as `--chart-*` lost contrast in dark mode; the
  tooltips the theme's popover. Found in the walk: a field group turns its
  text red when invalid, which a div inherits and a textarea didn't.
- **Tests**: `typeText`, `valueOf` and `selectAt` (`web/src/test/expression.ts`)
  replace `fireEvent.change` and `setSelectionRange` on these fields; a
  jsdom shim gives Range the measuring CodeMirror calls. A text query now
  finds an expression's own tokens too, so one that means the Reads tree
  ignores `[data-expression] *`.
- **Walked through nginx**, light and dark: styled, its `<style>` nonced,
  completion offering `nodes.customer.body`'s fields, a syntax error
  marked, nothing in the console. The completion list can run past the
  side panel's edge: for the design pass.
- **The templates**, the URL and a header's or a query parameter's value,
  in the step's Request and on an upstream's page, and the URL in both
  New upstream forms. The package has a second language for them,
  `jsonataTemplate`: text, with JSONata mounted inside each `{{ }}` by
  Lezer's `parseMixed`, "the resulting trees ... attached to the main
  tree using NodeProp.mounted" ✓ [8]. Completion and the marks are the
  expression's inside the braces, as CodeMirror looks up "values
  associated with the language active at a given point" ✓ [9]. Its
  grammar splits as `internal/transform/template.go` does: an
  interpolation ends at the first `}}`, a string's too, and nothing
  escapes a `{{`. It marks a `{{` nothing closes and a `{{ }}` with
  nothing in it, the server's two template errors. Typing `{` closes
  it, so `{{` makes `{{ }}`.
- **A template is one line**, as the input it replaces was: a newline
  typed or pasted is taken out in the same transaction, and Enter submits
  its form, as an input's does (the library's New upstream). It's an
  input's 32px high, and every field's text starts 10px in, as an
  input's does, with the 6px CodeMirror gives a line counted in. It completes what the step's body reads: the run in
  a step of its own, an upstream's parameters on its page.
- **`ExpressionEditor` moved to `components/`**, as the library's New
  upstream is a second feature to use it (web.md).
- **Found in the tests**: the editor kept the id and label it mounted
  with, so a header row that moved up when one above it was removed kept
  its old name, as the input it replaced didn't. Both follow its props
  now.
- **Found running the package's tests**: pnpm run inside the package takes
  it for a workspace of its own, as it has its own `pnpm-workspace.yaml`,
  and installs a second CodeMirror there, which fails every editor in the
  app with "multiple instances of @codemirror/state". Its tests run from
  `web/` with `--filter` (CLAUDE.md).
- **The browser test**, `web/e2e/expressions.spec.ts`: the upstream's URL
  completing its parameter inside `{{ }}`, a header's empty `{{ }}`
  marked, a transform's expression completing `nodes.user.body`'s fields
  and `$const`'s names, and a stray `)` marked, each mark's message
  read from its tooltip; no console errors. The server's check coming
  back marks the field invalid, which can put a hover tooltip away as it
  opens, so the test hovers again until it shows.
- **Mutation checks**, each caught: the one-line filter gone, or its
  deletions read as positions before the change; Enter not submitting;
  the label fixed at mount; the template's own error said twice; no
  mixed parse; inserting where the cursor is before the field has had
  it. `$const`'s completion survived the web tests, so the browser test
  checks it, and caught it.
- **Step C is built.**

## Built (2026-12-22), step D

- **The browser test covers the rest of Done means**: Tab leaves a
  template and an expression, and puts nothing in either; Mod-] and Mod-[
  indent; the cursor beside a bracket marks it and its pair; and a test's
  JSONata check, once the test has run, offers the fields of the body that
  came back (`web/e2e/expressions.spec.ts`).
- **Mutation checks**, each caught by it: Tab bound to indenting
  (`indentWithTab`), the bracket matching gone, and a check given no
  fields to complete.
- **Walked through nginx** in Chromium, light and dark, at 1440×900 and at
  a phone's 390×844 with touch: CodeMirror's one `<style>` nonced, no CSP
  violation, nothing in the console, the page no wider than the screen.
  Completion offered `nodes.customer.body`'s fields and an upstream's
  parameter inside `{{ }}`; a mark's message showed on hover, and on a tap
  on the phone.
- **Found in the walk, and fixed**: a long URL wrapped onto a second line,
  which split a `{{` and grew the field past the method beside it. A
  template now scrolls with the cursor, as an input does, with no
  scrollbar in its 32px; an expression still wraps.
- **Looked at, and left**: the completion list overlaps the panel's edge,
  as a popover does, and stays inside the window, clamped at its edge, so
  step C's note is no fault. On a phone, the open panel is still wider
  than the screen (36px now) and Fit View leaves part of a wide graph off
  the canvas: the editor at phone width, put off until plan 05 (README,
  2026-11-03).
- **The learning chapter**: the course's file 14, on editing an engine's
  expression language in the browser.
- **The nonce moved** into the `<meta>`'s `nonce` attribute, which the
  browser hides from the page's markup (open questions);
  `web/src/lib/csp.test.ts` failed on it first. CodeMirror's `<style>`
  still showed it, so style-mod is patched to set `.nonce`; a browser
  test serves the built page under a `style-src` with a nonce, as nginx
  does, and failed on that first: the nonce styles every editor, nothing
  is refused, and no attribute shows it.

## Done means

- Every expression field highlights JSONata, matches brackets, and offers
  the fields, constants and functions there are.
- A syntax error is marked where it is as it's typed; the server's
  problems show as they do now.
- Nothing the page's CSP refuses, through nginx, in either colour mode.
- The keyboard never gets stuck in a field.
- `just check` is green.

## Open questions

- What "formatted in your style" means: indentation, where lines break,
  spacing around operators.
- Answered 2026-12-22, moved: the page's nonce was in
  `<meta name="csp-nonce">`'s `content`, which isn't hidden, and is now
  in `<meta property="csp-nonce">`'s `nonce` attribute, read through
  `.nonce`. Browsers hide a `nonce` attribute, "an empty string will be
  returned" [10], so markup can't read it out. Measured in Chromium 156:
  `getAttribute("nonce")` gave `""`, `.nonce` and
  `getAttribute("content")` the whole value. `property`, as Vite's own
  client reads it (`meta[property=csp-nonce]`, then `.nonce`), since a
  `name` "then the content attribute must also be specified" [12], and
  that would give the nonce away again. Plain HTML wants one of `name`,
  `http-equiv`, `charset` or `itemprop` on a `<meta>` [12], so a validator
  flags it; no browser minds. Found writing the learning chapter.
- Answered 2026-12-22, patched: CodeMirror's own `<style>` was still in
  the markup with the nonce. style-mod 4.1.5 set its `nonce` before
  inserting it, which hid it, then again as each further editor mounted
  (`setNonce`), comparing with `getAttribute("nonce")`, which the hiding
  emptied; an attribute set on an element already in the page isn't
  hidden. Measured in Chromium 156. `web/patches/style-mod@4.1.5.patch`
  sets and compares `.nonce` instead, whose setter "does not update the
  corresponding content attribute" [13]; a `<style>` given only `.nonce`
  passed the policy with no attribute at all. pnpm applies it as it
  installs, the web image too, and refuses to install once style-mod is
  another version ("The following patches were not used", measured), so
  it's looked at again then. Reporting it to style-mod is still to do.
  The risk was low before it: `img-src`, `font-src` and `style-src` are
  `'self'`, so CSS that matched on it couldn't fetch from anywhere else to
  tell.
- Checked then too, and fine: a page with a validator can come back as a
  304 whose fresh nonce doesn't match the stored body's, as RFC 9111 has a
  304 update the stored headers [11], and that unstyled a test page in
  Chromium. Ours is sent `no-cache` with no `ETag` or `Last-Modified`, so
  each visit is a 200 with its own nonce.
- Answered in building C: a JSONata check in the Tests panel completes
  `status`, `headers`, `body` and `ms`, and the last answer's headers and
  body below them.

## Sources

Read 2026-12-19 ✓.

1. https://registry.npmjs.org/@jsonhero/codemirror-lang-jsonata
2. https://unpkg.com/style-mod/src/style-mod.js (4.1.5)
3. https://cdn.jsdelivr.net/npm/@codemirror/view@6.43.0/CHANGELOG.md
4. https://codemirror.net/docs/guide/
5. https://codemirror.net/examples/lang-package/ and
   https://github.com/codemirror/lang-example (archived 2026-04-16, moved
   to https://code.haverbeke.berlin/codemirror/lang-example)
6. https://nginx.org/en/docs/http/ngx_http_core_module.html#var_request_id
7. https://nginx.org/en/docs/http/ngx_http_sub_module.html and
   https://nginx.org/en/docs/http/ngx_http_map_module.html

Read 2026-12-21 ✓.

8. https://lezer.codemirror.net/docs/guide/ (Grammar Nesting)
9. https://codemirror.net/examples/mixed-language/

Read 2026-12-22 ✓.

10. https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/nonce
11. https://www.rfc-editor.org/rfc/rfc9111.html#section-4.3.4
12. https://html.spec.whatwg.org/multipage/semantics.html#the-meta-element
13. https://html.spec.whatwg.org/multipage/urls-and-fetching.html#nonce-attributes
