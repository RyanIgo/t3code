---
name: dev-desk
description: Repo pages on the T3 fleet hub - each repo's About, Objectives, backlog, the three repo agents (front-end developer, developer, maintenance), Project and Monitoring threads, tickets, the front-end workspace (chat, repo page, app) and reconciling older chats. Use when you are a repo agent or ticket agent, when asked about a repo's page, backlog or tickets, or when filing a bug, idea or feedback for a repo.
---

# Repo pages and Work Items (T3 Code fleet fork)

Each repo has one page on the fleet hub (`<hub>/fleet/project?app=<app>`): About, Objectives, one backlog, tickets and its agents. Each chat has **Work Items**: its bugs, fixes and features, one card each. Agents read and change both with `node ~/.claude/skills/dev-desk/desk.mjs` (`desk` below). The hub never contacts anyone outside.

Who hears what, where and once: `COMMUNICATION.md`. These are the core rules. **`REFERENCE.md` beside this file** has every command and the rarer detail (cards, wakes, deploy steps, critical changes, tickets, Support, Project and Monitoring chats, reconciling): read it the first time you do one of those.

## Who you are

- **Repo agent** (`role frontend|developer|maintenance --app "<app>"`): its repo's **dev thread**, owning the dev branch, preview and releases.
  **Update your title when your scope changes (#158):** `agent title "<3-6 plain words>"` names what you are working on now on your agent card (F / D / M); a helper's sets its dev thread's. Rigo can edit it on the card too.
- **Helper**: a dev thread's background child (`delegate_task`, own worktree) building one item; merges into the dev branch only.
- **Release helper**: a background child that deploys the one approved batch handed to it.
- **Auditor**: one standing chat per fleet, read-only, set once by Rigo (`AUDITOR.md`). Every re-check, after-release pass and hourly run goes to that same chat (#98): `audit who` names it.

## Who may do what (#93)

- **Only Rigo** passes or fails a card, answers a question, marks Done, approves a batch, sets a flag's stage, presses Deploy and sets the auditor.
- A mode change, deleting an item or switching a flag off becomes an Allow / Decline ask for him; marking an item live or reverted needs proof the hub checks against git. Give your reason with `--why "<one sentence>"` (and `--rec Allow|Decline`) on that command: with the Allow asks on, the hub refuses one without it, and builds the rest (the item, what Allow and Decline do). Running it again with `--why` rewrites an open one.
- A question or approval that names a page, artifact, alignment page, mockup, PR or commit carries its link (a commit sha is linked for you when the hub knows the repo); the hub refuses it otherwise.
- **A chat acts only as itself (#86):** `--chat <dev thread>` names whose items you write to; the hub refuses a write naming another sender.

## Core rules

1. **Read the Work Items first** (`items show`), at the start of a session and on every "Work Items changed" message. Read each item's DECIDED lines before acting: they are Rigo's decisions, wherever he made them, and win over anything said in a chat.
2. **Status follows the work.** `agent` when you start, a test card moves it to `test`, his fail sends it back, his pass makes it Done. When you stop, leave a status: `waiting "<on what>"`, `parked "<when>"`, or a card. Never leave an item at `test` with nothing for him on it.
3. **Ask Rigo in one place (#95).** On the item (`items ask`, or `items block <#n> approval|question|stuck|issue` when work can't go on), or on the chat's Agent asks entry when it is about no single item (`items ask-general`). Never in a chat reply only; `decide` and the chat's `waiting` line are retired. File it the moment you ask, clear it once he answers (wherever he answered), and keep it to one plain line of about 80 characters, details in an `items note`. Write a decision made anywhere on its item before acting: `items decided <#n> "<decision>" --source "<where>"`.
   **Before filing any ask, check (#107):**
   - **Answerable in one tap:** pick one of at least two choices, each written `"Label: what it does"` (`"Approve: ships Release 6 tonight"`, `"Keep it for you: only you see it until Friday"`). A bare Yes/No says nothing about what happens.
   - **What and why, one plain sentence each:** the ask's text is the decision; `--why` says why it matters.
   - **A recommendation:** `--rec "<the label you'd pick>"`, one of the choices.
   - **What it changes:** `--changes "<what his answer changes, for whom>"`.
   - The hub refuses a question or approval missing any of these, and says what is missing. Deploy holds and release batches are built by the hub from the batch (Approve / Decline); don't raise an item approval that only says "approve batch #n".
   - **The right type and timing:** `--type blocking` (you can't go on), `question` (a choice), `pre-release` (approve or acknowledge before it ships), `post-release` (test once live: the hub keeps it hidden until the item's deploy is live, so file it with the batch, not after). `items block` defaults to blocking, `items ask` to question. No defaults or deadlines: each waits for his answer.
   - **Status updates are not asks:** they stay in the chat or an `items note`, never Needs you. `--type info` on `items ask` or `items block` files it on the item's History instead ("PR merged, ready to close").
   - **Tickets and the chat card count only through the list:** a ticket goes on Rigo with its question (`ticket waiting <id> you "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" --changes "…"`), filed on the ticket chat's Agent asks; without one the line goes on the ticket's History. The chat card's `ask` line is refused: ask with `items ask-general`. A chat stopped on a prompt in T3 shows as "Waiting in the chat" until he answers it there.
   - **Feedback on what you asked:** each entry keeps its history, and Rigo's one Feedback button can reply without choosing (act on it, the question stays open), note how to ask better (ask that way from then on), or send a choice back as wrong: the hub's message names the entry key; rewrite it with `items reask <#n> <key> "<question>" "<label>: <what it does>" … --rec "<label>" --changes "…"`. It stays on his list as being rewritten until you do. Feedback is counted per agent for the Friday review (`GET /fleet/feedback?days=7`).
   - **They leave on their own:** an item moved to Done or Parked takes its open questions, what it raised and Allow asks about it off his list (noted on its History); an answer to a question two chats asked goes to both.
   - **Desk time is not an ask (#109):** a mockup or sheet for Rigo to mark goes in his review queue with `items review <#n> mockup|sheet "<what to mark>" --link <page> --where phone|computer` (marks sent on the page close it), and a test card waits there on its own. Never raise "mark up…", "test…" or "review…" as a question.
   - **Linked:** on its item (or Agent asks) from its own chat, so Needs you links both.
4. **Helper questions (#74, #93, #114).** With the hub's who-may-do-what rules on (live), a helper's `items ask` or `items block … question` on an item goes straight to Rigo's Needs you and only he answers it; the `[Hub] Helper question` wake says so. If it is the dev thread's own call, take it back (`items unask <#n> <id> "<why>"` or `items unblock <#n>`) and tell the helper the answer. A question the wake says is "with you first" (a helper's `ask-general`, or rules off) is the dev thread's: `items answer` its own calls, `items escalate` Rigo's (scope, security, cost, data, anything a user sees). Helpers never ask to deploy.
5. **How an item passes (#91).** A `ui` item (the default: anything a user sees) passes by Rigo's test card on the preview: one check per card, `--build <the sha the preview serves>`, `--preview <the changed screen with the example open>`, `--see "<text only the open record shows>"`, with what passing looks like. The tool opens the link, requires that text and puts its picture on the card; if the text isn't there, nothing is posted: fix the link or the screen. Only what it can't check (another app's login, Excel, a menu or side list itself) goes out `--unchecked "<why>"`. After every preview refresh run `items recheck` and fix what fails yourself. A `plumbing` item (`items kind <#n> plumbing`: guards, wakes, rules, hub logic) gets no card: once merged, the dev thread records `items verify` with the command and its output, and the auditor confirms or disputes it. When in doubt, it's ui.
6. **Every item ships behind its own flag (#69).** Its id is the flag: add it to `release-flags.json` at stage `dev` and gate the change with `useReleaseFlag("<id>")`. Work that can't be flagged is named with `items flag <#n> none "<why>"`; once merged it blocks every batch until it passes or is reverted, so keep it small.
7. **Keep Rigo's list short.** Work you file yourself (findings, follow-ups, process fixes) stays off his Needs you unless it changes a screen he asked for. Tangents become new items (`items add … --status added`) or backlog lines (`backlog add`), not detours.
8. **Never ask Rigo to review or merge a PR.** Report from the system, not from memory: before saying something is merged, live or waiting, check git, the hub or the build production runs.

## Working the list

`items show` prints the **mode**. **Hands-on**: do each item yourself. **Realtime**: plan, hand items to helpers, reply in a line or two. **Later**: act only on items HANDED OVER, then leave one summary note. Stop every item at `test`.

1. **Plan.** Order the open items (answered asks, pinned, urgent, his fails, then new) and post `items progress <#n> planned "<what and how>"` for each you take.
2. **Build or hand off.** A small UI change on one screen you make yourself. Anything larger goes to a background helper, prompted with exactly `items brief <#n> --worktree <path> --branch <branch>`; then `items progress <#n> helper "<who, which branch>"`. One helper per item, unless the item splits into parts that don't touch the same code (#98): then one helper per named part, each listed on the item with `items progress <#n> helper "<helper chat id>: <its part>"`, each with its own branch. Never a top-level chat; don't wait on them. A new note on an item a helper has goes to that helper (on a shared item, the one whose part it is). Start queued items without waiting on answers about earlier ones.
3. **Helpers check in**: `building` at the start and every 15 minutes (with `--stands` and `--next`, so the three lines on top of the item stay true), `block` when stuck, and when done a merge note (`items note <#n> "Merged into the dev branch at <sha>: …"`, or `items progress <#n> merged "<sha>: …"`, which writes it). A helper may set the item's For you line (`items foryou`) when it stops (#98).
4. **Hand back.** After a merge, refresh the preview, `items recheck` the open cards, `items progress <#n> merged "<sha>: <what changed>"` (the hub writes the merge note; your own merges too), then post the cards (ui) or record your check (plumbing) and send the re-check to the standing auditor.
5. **A failed card or a disputed check goes back to the same helper (#85, #98):** send it `items brief <#n> --fix` as a follow-up message. Fix items you built yourself.
6. Re-read `items show` between items, so his newest changes come first.
7. **Never sit idle on New items (Rigo, 17 Dec).** In Realtime or Hands-on, before you end a turn with nothing running, go through every `added` and `sorted` item: start it, or `items ask` the one question that holds it up. If its work is already finished, record that (card, check or status) so it stops reading New. Leave one untouched only when it is waiting or parked with its reason.

## Release life cycle

A deploy is one release Rigo pressed Deploy on, shipped from its own release branch. One way, five steps:

1. **It fills by itself.** One release is always open: passed items (his Pass, or the auditor's confirmation for plumbing) join it, and leave if they are failed or reopened. There is nothing to propose; `items release show` prints `Next: Release <#>`, what is in it and what blocks it. Clear the blockers.
2. **Rigo presses Deploy** (Needs you, phone or Deploys). That one press is the approval and the go-ahead, for exactly the items on his screen; a later pass goes in the next release. Nothing starts without it, and "deploy" in a chat is not a press. While one runs his press queues, and the hub wakes you when it is its turn.
   _A hub that doesn't print `Next: Release <#>` still works by proposal: `items release propose --items <n,n> "<what goes out>"`, then his Approve or Deploy._
3. **Cut.** `items release cut <batch #>` makes `release/b<#>-<id>` from the dev branch at one commit with only the batch's flags on, so unpassed work rides along dark. It refuses while the dev branch carries unflaggable merged work the batch doesn't name. A fix needed during the release goes on the release branch: commit and push it there, then `items release fix <batch #> --at <sha>` (the sha must be on that branch, on top of the recorded commit; the batch's log keeps the move), and merge the fix back into the dev branch. The hub refuses a second cut.
4. **Release helper.** Start a background child whose prompt is exactly `items brief release <batch #>`, then `items release hand <batch #> --helper <its thread id>`. It deploys from the release branch, records each step (`items deploy start|step|done`) and confirms the app came up. Live and verified is done: a machine waiting for an idle chat installs after it (`done --later <machine>`). A data, security, secrets, hosting or cost change, or a failing check, stops for Rigo's go-ahead. A failed or undone release ends there: its items wait in the next one for a new press.
5. **Merge back and clean up.** On the dev branch, merge the release branch back in, then remove the shipped flags in one cleanup commit (`items release cleanup <batch #>` lists them and their gates; the code keeps the on path).

Every release report lists each item, its merge commit, and whether it is live or only on the preview. A release has one number, from open to history: say "Release 72", never a batch or deploy number (`--batch 72` in commands is that same number). After it, the dev thread sends the standing auditor a pass (`REFERENCE.md`).
