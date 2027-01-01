---
name: t3-artifacts
description: Publish any page for Rigo on the fleet hub - mockups, alignment pages, reports and explainers - with a stable link that works in this chat, the Review window, his phone and for teammates (T3 Code fleet fork). Use instead of claude.ai Artifacts whenever the hub is reachable. Not for tests or checklists - those are test cards on the Work Item (dev-desk).
---

# Artifacts (T3 Code fleet fork)

**Use this, not claude.ai Artifacts.** In the fleet every page for Rigo (a mockup, an alignment
page, a report, an explainer) goes on his hub, whichever model you are: no sharing step,
one look across Claude and Codex, and it opens beside the chat. Use the claude.ai Artifact tool
only when he asks for one by name, or when this script says the hub can't be reached (then say so
in one line).

An artifact lives on the user's fleet hub. When your reply contains its link, T3 shows it right
under your message and in the Review window. It saves what people do as they go, and the link
(`https://<hub>/a/<id>`) works on the user's phone and for teammates they've let in.

Publish and read with the script next to this file:

```sh
node ~/.claude/skills/t3-artifacts/artifact.mjs publish spec.json   # or: ... publish - < spec.json
node ~/.claude/skills/t3-artifacts/artifact.mjs read <id>
node ~/.claude/skills/t3-artifacts/artifact.mjs list
```

(Codex: `~/.codex/skills/t3-artifacts/artifact.mjs`.) `publish` prints the id, the URL and a
markdown link. **Put that markdown link in your reply on its own line**: that is what shows the
artifact in the chat. If the script says there's no hub address, ask the user for it.

## Tests and checklists: Work Items, not sheets

Test sheets are retired (Rigo, 2026-12-09): he wants every check as a **test card on the Work
Item**, not a separate page. Post each check with dev-desk:
`items test <#n> "<what to do, with the exact link>" --build <sha> --preview <url> --pass "<what passing looks like>" --where computer|phone`.
`publish` refuses a spec with `rows`, and old sheet links say the page was removed.

## HTML pages

For a page that should persist, publish `{ "title": "…", "html": "…" }` (or `"htmlFile"`,
a path relative to the spec). Keep it self-contained (inline CSS, JS and images). It gets T3's
theme variables, like `html_render` pages, and `window.t3artifact`:

- `t3artifact.state`: the last save, `{ data, by, at }`, or null.
- `t3artifact.save(data)`: saves `data` (JSON, up to 256 KB) for everyone.
- `t3artifact.submit(text, data)`: records a submission and, in this chat, sends you `text` and `data`.
  Where the hub has delivery on (`t3artifact.delivers`), it instead queues `text` for the chat that
  published the page (yours), which gets it as a new message even after you finished, and resolves
  with `{ submission }`: its `delivery` is `queued`, `delivered` (with `deliveredAt`) or
  `undeliverable` (with `reason`). `t3artifact.submissions()` reads them again. The same text sent
  twice within 10 seconds is one send (`repeat: true`).
- `t3artifact.onChange(fn)`: called when someone else's save arrives.

## Living docs (a charter's doc)

A charter is one doc with tabs (Charter, Plan, Sketches, Notes) that you edit in place, never a
claude.ai Claude doc. Set its `/a/<id>` link as the charter item's link (dev-desk `items charter`).
Rigo sees each edit beside the chat within a second or two, and every change is a version he can
read and restore.

- Make it: publish a spec with `tabs` instead of `html`:
  `{ "title": "Charter #<n> <name>", "author": "<who you are>", "tabs": [{ "key": "charter", "title": "Charter", "htmlFile": "charter.html" }, …] }`
  (without `tabs` it starts with the four charter tabs, empty). Keep its id.
- Change one tab, never the whole doc:
  `node artifact.mjs tab <id> <tab> <file.html | -> --author "<who you are, e.g. M8 helper>" --base <version you read>`.
  A refusal means someone changed that tab after the version you read: `read <id>`, redo your
  edit on top, send again. Each tab is an HTML fragment (headings, paragraphs, lists, tables).
- `versions <id>` lists the changes; `restore <id> <version>` puts an old one back as the newest.
- **Rigo edits the text and comments on it in place.** Each comment, and each of his editing
  sessions, reaches your chat as a `[Hub]` message. His words stand: take them into your work.
  - Answer a comment in its thread: `node artifact.mjs comment <id> --reply <thread id> "<answer>" --author "<who you are>"`.
  - Never write over his text. Propose a change he accepts or turns down:
    `node artifact.mjs suggest <id> <tab> --find "<exact words>" --replace "<new words>" --note "<why>" [--reply <thread id>] --author "<who you are>"`.
    A `tab` write over words already there goes in as one whole-tab suggestion instead (`suggested`
    in its answer); an empty tab, a new tab and your own working doc tab are written directly.
  - `comments <id>` lists the open threads and suggestions (`--all` for resolved and decided ones).

### Numbered references on every page (Rigo, 1 Jan)

Rigo gives feedback by speech-to-text, so everything he might point at carries a short number he
can say: tabs and diagrams (D1, D2 …), every box in a diagram (`D2.3 Hub server` in its label),
arrows that matter (D2.a, D2.b … in the label or a legend under the diagram), sections and
paragraphs (1, 1.1 …), table rows, options and findings (P1, P2 …). He says "D3.4 should be two
boxes" or "P2: skip it"; a number must mean the same thing on the next version, so add new ones at
the end instead of renumbering.

### Diagrams in a living doc

A diagram is a tab of the doc whose text is Mermaid; the page draws it, and Rigo adds boxes and
arrows from its toolbar and pins comments to a box or an arrow. Use one for how data moves between
systems and endpoints, for back-end features, front-end screens, and how agents and people talk.

- Write one: `node artifact.mjs diagram <id> <tab> <file.mmd | -> --title "<Back-end flow>" --author "<who you are>" --base <version you read>`.
  A new tab is written directly; over words already there it goes in as a suggestion.
- Read one: `node artifact.mjs read <id> --tab <tab>` prints its Mermaid text.
- A comment on a box quotes the box's line (`hub[Hub server]`), on an arrow the arrow's line. Change
  it with `suggest <id> <tab> --find "<exact Mermaid words>" --replace "<new words>"`: he sees it
  drawn before he accepts.
- **Architecture level, never step-by-step logic** (Rigo, 1 Jan): each box is one system, service,
  store or screen with one responsibility (a duck is a duck); arrows say what data passes
  (`page -->|comments| hub`). No decision diamonds or loops; keep it to about 12 boxes, and split a
  bigger picture into a second diagram. Start with `flowchart LR`; shapes: `id[Service]`,
  `id[(Data store)]`, `id(Screen)`, `id([Person or outside system])`; group with `subgraph`.

## Mockups

For a story's mockup round (dev-desk "Mockup first"), publish an HTML page with one
`<section data-screen="<id>" data-title="<name>">` per screen and `<body data-round="<n>">`, and
paste `mockup-marks.html` (next to this file) at the end of the body. **At most 4 screens a round
(#217):** the hub refuses more; show the ones that need his eye now and the rest next round. Rigo
marks only what needs a change (Change this, Flag TODO, Not relevant, with a note): **an unmarked
screen is fine, build it as shown.** "Looks good, build it" approves the whole round in one press;
"Send marks to the lead" sends his marks as one message; the page shows whether it reached you.
Publish later rounds in place (same `id`, round + 1). Marks for a round you already moved past, or
that you already read with `artifact.mjs read`, are dropped instead of waking you. Then put it in Rigo's review queue on its Work Item (dev-desk):
`items review <#n> mockup "<what to mark>" --link <url> --where phone|computer` (a sheet: `sheet`).
It leaves the queue when he sends his marks; don't also ask him to mark it (#109).

## Rules

- In the thread, point to the artifact in one line ("Mockup round 2 is in the side panel"); Rigo
  works on it beside the chat, not in it.

- Say in one line what the user should do on it; don't restate the page.
- One artifact per job. Update it in place (same `id`) rather than publishing a new one.
- For a few quick decisions, plain numbered questions in the reply are faster. Use an artifact
  when results should persist, be filled in over time, or be filled in by someone else.
