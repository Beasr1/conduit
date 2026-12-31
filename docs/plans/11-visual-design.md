# 11 — Visual design

Status: brief taken 2026-10-28; style tiles made and picked 2026-12-22,
Sage first, and tokens begun. The pass was to start once 04 was done,
before 05 and 10, so page mode and the expression editor would be built in
the new look; 10 was built first, so its fields take the new tokens with
everything else. Written before its milestone starts because the brief
already decides what the editor shows and says.

## Goal

Conduit looks designed rather than assembled: calm, precise and simple,
with the emphasis on the canvas and the data. How a design pass runs is in
docs/working-style/design.md; this plan is Conduit's own.

**Done** when every screen meets design.md's floor in both colour modes, at
desktop and phone widths, and you've signed off the screenshots.

## The brief (2026-10-28)

Eight questions, asked the way design.md says, and three that followed.
Where an answer wasn't one of the options, it's given in your words.

| Question | Answer |
|---|---|
| Who uses it | your assumption: the graph is for non-technical people, and a step's detailed view (its request, its mappings) for technical ones |
| How it should feel | calm and precise |
| Looks to sit next to | Linear, Figma, Tines, n8n / Make |
| Never | the dark hacker look: black, neon green or red, everything in monospace. Cute touches are welcome, but not everywhere |
| What people remember | simple and nothing loud, with the emphasis on the canvas and the data. A run coming alive across the graph is good, but every time it would grate: it belongs to a preview or a simulation |
| What a step shows | a plain name first, with what it calls in small type under it |
| What it's called | "step" |
| How tightly it's packed | a roomy graph and a compact detail panel |
| Colour mode | not asked: both, following the system (web.md) |
| The graph | the top level, with every feature, request settings included, but visually simple |
| The advanced view | page mode (05) becomes it: steps in order, a card each, showing what comes in, what's mapped into the request, the response to expect, how it's mapped and what goes on. Keyboard-first, and technical words are fine there |
| The step's name | added here, not in 04 |

## What follows

Decided by the answers:
- Text on screen says "step"; code, the API and expressions keep "node"
  (design.md, Words).
- A step gets an optional name, shown first on the canvas. The id stays,
  since expressions use it. It's a new field in the definition, which the
  engine ignores, added in this plan; until then the canvas shows ids.
  Added 2026-12-23: `name` on a node in `schema/workflow.yaml`, not
  blank and at most 200 characters, checked in `workflow.Validate`; a
  Name field above Id in the step's panel, which goes in as it's typed;
  and the canvas showing the name in place of the id, or the id in the
  code font while there's none. Adding a step still asks for its id only,
  and the showcase names its main workflow's steps.
- The canvas stays pointer-first: edges are drawn by dragging or by
  clicking two handles. Page mode is the keyboard way to build. WCAG
  accepts that only if page mode provides "all of the same information and
  functionality" as the graph, so every workflow has to fit in it (the
  roadmap's 05 row).
- A normal run shows each step's status plainly, a colour and a word,
  without a flourish. The playback (steps lighting up as the run reaches
  them, branches visibly running side by side) belongs to previews and dry
  runs (07).

My reading, for the style tiles to confirm or overturn:
- Two layers. The graph speaks plainly: names, an icon for each kind of
  step, no code. The detail panel is technical and compact: the request,
  the mappings, code in the code font.
- From the four looks: quiet chrome like Linear's and Figma's around a
  friendlier canvas like Tines's and n8n's, with colour that means
  something (the kind of step, its status) rather than decorating.
- Cute touches in two places at most, chosen from the style tiles.
  Candidates: the empty workflow list, and the first run that succeeds.

## Palettes to try (2026-11-01, your note; picked below)

Three combinations you saw, for the style tiles to try:
- Black, cobalt blue and acid lime.
- Orchid pink, violet and orange.
- Sage grey, beige and burgundy.

Mine, for the tiles to settle, not to rule any out:
- The first sits near the brief's "never", black with neon green, so its
  lime would be an accent rather than text, and it needs a light mode too.
- The second is the loudest where the brief asks for nothing loud, so its
  colours would mean something, a step's kind or its status, rather than
  fill.
- The third is the calmest, nearest "calm and precise".
- Each has to meet the floor's contrast in both modes (design.md).

## Picked (2026-12-22)

Sage first, then Orchid and Cobalt level. And all three stay, switchable
from config, so each can be tried on the real app:

- **A theme is one file** in `web/src/themes/`: `sage.css`, `orchid.css`,
  `cobalt.css`. Each sets the same roles, the shadcn names the components
  already use (`--background`, `--card`, `--primary`, `--muted-foreground`,
  `--destructive`, `--input`, `--ring` and the rest), its colours light and
  dark, its fonts (`--font-ui`, `--font-display`, `--font-code`), its
  `--radius`, and three code colours for expressions.
- **The switch is one line**, `@import "./themes/sage.css"` in
  `web/src/index.css`. Tailwind 4 has no `tailwind.config.js`: theme
  values are CSS variables in `@theme`, which is what makes the utilities
  [1], and "JavaScript config files are still supported for backward
  compatibility, but they are no longer detected automatically in v4"
  [2]. So that line is the config, and a build carries only its theme's
  fonts.
- **Why roles, not colours**: nothing in the app names a colour (one
  `bg-black` backdrop aside), so a theme changes every screen without a
  component changing.
- **Each theme's pairs measured** against the floor, light and dark: text
  4.5:1 on the page and on a card, an input's edge and the focus ring
  3:1. All pass; the closest is a code string at 4.65:1.
- **The canvas follows the theme**: React Flow's own greys are mapped to
  the roles, its lines and points at the input's 3:1, where its `#b1b1b7`
  on white was 2.1:1.
- My push: three themes kept means every new role is set six times and
  measured six times, against "few of everything" (design.md). Keep them
  while you try them in the app; once one is chosen, delete the others
  and their fonts.

## Steps

- [x] Style tiles: two or three directions as rendered pages (colours,
      type, a step on the canvas, the detail panel, the workflow list),
      light and dark, as PNGs, the palettes above among them. You pick.
      Made 2026-12-22: `docs/plans/11-style-tiles.html`, one direction per
      palette, A · Cobalt, B · Orchid and C · Sage, each a frame at 1440 px
      in light and in dark, showing a run on the canvas. Every frame
      measures its contrast pairs against the floor and all pass; the
      lowest is a connection at 3.3:1 against 3:1. Picked: Sage first.
- [x] Tokens in `web/src/index.css`: colours, a type scale, radii,
      spacing, focus. Fonts are bundled, since the CSP only allows fonts
      from our own origin (`font-src 'self'`).
      So far (2026-12-22): colours, fonts, radius and the focus ring, as a
      theme file each (Picked, above). The type scale, 2026-12-23: the
      tile's, four sizes with a job each, in `index.css`, and Tailwind's
      others taken out, so lint refuses a size off it. 12/16 for what's
      secondary and for code, 14/20 the body, 16/24 a heading and what's
      typed on a phone, 22/28 a page's title; 400, 500 and 600. Code is
      12 wherever it sits: DM Mono is as tall as Hanken Grotesk but wider
      ("Find the customer" is 143 px in it at 14, 114 in Hanken), so 12 of
      it sits level with 14 of the text. Measured through nginx, every
      text on the lists, the editor, the upstream page, a dialog and
      sign-in is on the scale; before, there were 12.8, 18 and 20 px, code
      at 14, and a wordmark at the browser's 16. The spacing scale,
      2026-12-23: five of Tailwind's 4 px steps, 4, 8, 12, 16 and 24, each
      with a job, in `index.css`. Tailwind makes every multiple, so a lint
      rule, ESLint's own `no-restricted-syntax`, refuses any other padding,
      margin or gap outside `components/ui`. Our code had used nine steps,
      2 to 24, with 52 classes off the five; the tile used thirteen, so it
      set none. A panel's and a form's groups are 16 apart, from 20, for
      the compact panel the brief asks for; an icon sits in its line's
      middle, as tall as the line, rather than nudged 2 px.
- [x] The canvas: steps, edges, handles of at least 24 px, selection,
      problems, run status.
      So far (2026-12-22): a mark of its kind on each step (a call, a
      workflow it uses, a transform, the response); while a run is shown,
      the lines it took in the run path colour (a role of its own in each
      theme, `--path`), a line that carried a failure from an Unhandled in
      the failure colour, and the blocks it took filled, their marks and
      words saying so too; points drawn 8 px and grabbed 24 px; the
      picked step ringed in the focus colour; no shadows. Found through
      nginx and fixed: Vite inlined a font under 4 KiB as a `data:` URI,
      which `font-src 'self'` refuses, so `vite.config.ts` keeps fonts as
      files, and the browser test serving the page under a policy now
      holds `font-src 'self'` too. Step names, first on the card, added
      2026-12-23 (What follows, above). The sizes, 2026-12-23: a card is
      272 px wide, from 240, which fits a name of about 20 characters
      beside a call's responses and of 13 beside a transform's cases,
      where "Pick the tier" was cut to "Pick the…"; Fit View stops at
      100%, so a small workflow's text stays at the scale's sizes. A
      connection's spoken name, 2026-12-27: React Flow's was "Edge from
      user to orders", by ids, "to #response" for a line into an answer,
      said as an "edge"; the drawn "if" and "problem" went unheard, as a
      name stands in for what's inside it, and two ways from one step,
      its 2xx and its Unhandled, had the same name. Now `toFlow` names
      each in the canvas's words, its steps by name, or by id while they
      have none, and what it leaves on: "From Find the customer, its 404,
      to Pick the tier, when its condition holds", and the canvas adds
      "with a problem" and what the run shown did with it. It's said as a
      connection, and so is what to press to select one. A step's spoken
      name, 2026-12-28: React Flow said each step, and the response card,
      as a "node" with no name, so going from one to the next said "node"
      each time; its hint offered arrow keys that moved nothing, and
      announced "Moved selected node up. New position, x: 10, y: 20"
      all the same. Now a step is named as its card shows it, by its name
      or its id, with its problems and how it went in the run shown,
      "Find the customer (2 problems)", said as the kind of step it is,
      "HTTP step" or "transform step"; the response is "Response", said
      as a card. Decided 2026-12-28: the arrow keys move a picked step,
      5 px a press and 20 with Shift, saved as a drag is, and what's
      announced says which way. A drag's end and a key's move come
      through one path. Read-only, the hints offer neither moving nor
      removing, and the response's offers neither anywhere.
- [x] The detail panel, the workflow list, sign-in, errors and empty
      states.
      Decided 2026-12-23: in the panel, a one-line field (a name, an id,
      what a step uses, a parameter) has its label beside it, in a column,
      as the tile has it, and an editor (an expression, JSON, a tree)
      keeps its label above, at its full width. Labels above are measured
      fastest to fill in; beside, the panel is a third shorter and scans
      as an inspector does, which the brief's compact panel asks for. The
      panel and the lists sit on the card's paper, as Sage's data does.
      So far (2026-12-23): the panel on paper, a step's kind marked by its
      title as on its card; Name, Id, what a step uses, and a parameter's
      or an input field's value beside their labels (`BesideField`), the
      value a one-line editor that grows as it's typed. The lists on
      paper, their rows to its edges. The empty workflow list has its
      drawing. A workflow, an upstream or an address that isn't there
      says so under the header, with the way back, where it said
      "Couldn't load it." or, for an address, showed no header; one that
      couldn't load says why, with Try again. Sign-in sits under the
      wordmark. The Runs and Tests panels, 2026-12-23, each a wall of
      text: a run leads with a mark and a word, "Failed in 11 ms,
      Unhandled answered 502", then when, on which revision and where
      from, then why it failed, cut to two lines; the run bar leads the
      same, with why it failed in full and the trace, which the list
      showed for every run. A test leads with its name, how it stands
      under it beside its mark; a suite run and a test's outcome are
      marked too. A failure is in the failure colour, mark and words; one
      that passed has its mark in the run path's colour and its words in
      the text's, as `--path` is under 4.5:1 as text on a picked row in
      Cobalt's light theme (4.47) and its lime is never text in the dark
      one; as a mark it needs 3:1, which it clears in all six. The
      failure colour as text is 4.74:1 at the least. A moment in the
      editor's lists is its day and time to the minute, "Dec 3, 6:06 PM",
      where it was "12/3/2026, 6:06:35 PM". The dialogs, 2026-12-23: each
      on the panel's paper, with its edge and radius, where it had the
      kit's look, a blur over the page, a ring, a larger radius and a grey
      band for its buttons, which for most is one. The page behind is
      dimmed plainly, 20% black in light and 50% in dark, where the kit's
      10% didn't show in dark and the blur did the work. Its title is the
      panel's, 600 on the scale's 24 px line, where it had no leading, so
      one that wraps no longer touches. A dialog that takes code or
      several fields is 512 wide, Run's JSON now among them; a question
      or a short field, 384. None is taller than the screen less 16 px
      at each edge; a taller one scrolls inside. In New upstream, a lone
      response's body takes its row, where a column waited for a Remove
      it can't have. A test's checks, 2026-12-23: each a row, read as
      it's said, its path, its matcher, its value, then Remove, as plan 18
      has them, where each was a bordered box with its matcher above,
      reached first, and Remove before the path. Four take 152 px, from
      384, so the last result shows without scrolling. Only the path
      grows, so the matchers are in line; a value has 80 px, eight
      characters, and a path about twelve, which scrolls past that as an
      input does. An exists check leaves the value's place empty, and a
      JSONata one takes the path's and the value's, wrapping as it grows.
      The toast, 2026-12-24: a workflow or an upstream that isn't there,
      or couldn't load, says so on its page, and no toast says it again,
      where "Request failed" with the server's words came up beside it.
      Its query is quiet until it has loaded; after that, a refresh that
      fails is still a toast, as the page keeps what it showed. A list or
      a panel that couldn't load keeps its toast, which says why beside
      its "Couldn't load them."
- [ ] Screenshots of every screen, light and dark, desktop and phone;
      `just check` green.
- [ ] design.md gains the rules this pass settles: the tokens, the type
      scale, where colour goes.

## Open questions

1. **Where do the cute touches go?** Decided 2026-12-23: one, on the
   empty workflow list, a small drawing of steps joined up, made of the
   canvas's own cards and lines. Seen once per person, so it never grates.
   The first run that succeeds stays plain.
2. **Body at 14 or 13?** Built at 14, the tile's specimen (14/20). The
   tile's frames were drawn at 13, for density; tried on the app, 13
   tightens buttons, labels and the toolbar a little and leaves the
   canvas and code as they are. It's one value in `index.css`.

## Sources

Read 2026-12-22 ✓.

1. https://tailwindcss.com/docs/theme
2. https://tailwindcss.com/docs/upgrade-guide#using-a-javascript-config-file
