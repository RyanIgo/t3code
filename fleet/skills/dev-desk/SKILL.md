---
name: dev-desk
description: Repo pages on the T3 fleet hub - each repo's About, Objectives, backlog, the three repo agents (front-end developer, developer, maintenance), tickets, the front-end workspace (chat, repo page, app) and reconciling older chats. Use when you are a repo agent or ticket agent, when asked about a repo's page, backlog or tickets, or when filing a bug, idea or feedback for a repo. Chats from the old Desk flow (planner, story lead, work, helper) read OLD-FLOW.md in this folder.
---

# Repo pages (T3 Code fleet fork)

Each repo has one page on the fleet hub (`https://<hub>/fleet/project?app=<app>`, all repos at `/fleet/repos`): About, Objectives, one backlog (Now, Next, Later, Parked, Done), tickets, and three agents. Agents read and change it with `node ~/.claude/skills/dev-desk/desk.mjs` (the commands below). The hub never contacts anyone outside, and Rigo starts every deploy.

**Older chats** started as a planner, story lead, work chat or helper follow `OLD-FLOW.md` in this folder (the GitHub-project Desk). New work never starts that way.

## Repo pages and the three repo agents (default way of working)

Each app has a **repo page** on the hub (`<hub>/fleet/project?app=<app>`): About (vision, goals),
Objectives (Now / Next / Later, shown as "Goals by horizon"), and one **backlog** (errors, updates,
feedback, ideas), shown as the page's **Work** list with the next long-lead step on top (Later,
Parked and Done start folded). Project info lives there, not in the repo and not in GitHub issues. `docs/PROJECT.md` keeps only architecture and build knowledge.

Three agents per app; each records itself once with `role <frontend|developer|maintenance> --app "<app>"`:

| Role                              | Does                                                                                                                                                                       | Doesn't                                                                          |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **frontend** (Rigo leads it live) | works directly in Rigo's chat: designs, iterates, takes his feedback; keeps the Work list's Now lane current; when he switches away, parks the work and sets the next step | route him to a planner, ask him to file things, make a test sheet unless he asks |
| **developer** (background)        | takes items Rigo or the frontend agent put in Now for it: refines, tests, opens PRs; hands back to the frontend agent                                                      | start an item nobody put in Now                                                  |
| **maintenance** (background)      | triages errors, dependency and platform updates; files them on the backlog; fixes small items as PRs                                                                       | product changes without Rigo's OK                                                |

```sh
node ~/.claude/skills/dev-desk/desk.mjs page                       # this app's page: about, objectives (shown as Goals), next step, backlog, agents
node ~/.claude/skills/dev-desk/desk.mjs page set next "<the next long-lead step>"
node ~/.claude/skills/dev-desk/desk.mjs page set now "<objective>" "<objective>"   # also next-objectives, later, vision, goals, repo <owner/name>
node ~/.claude/skills/dev-desk/desk.mjs records                    # each agent's record: repo, branches, home machine, chat, test port
node ~/.claude/skills/dev-desk/desk.mjs records set frontend --chat this --port 5740   # also --repo, --also, --dev, --prod, --machine, --tailscale
node ~/.claude/skills/dev-desk/desk.mjs backlog add "<title>" --kind error|update|feedback|idea --source "<where>" [--link <url>]
node ~/.claude/skills/dev-desk/desk.mjs backlog list [now|next|later|parked]
node ~/.claude/skills/dev-desk/desk.mjs backlog take <id>          # yours, into Now
node ~/.claude/skills/dev-desk/desk.mjs backlog move <id> done
node ~/.claude/skills/dev-desk/desk.mjs on "<what you're on, plain words>"
node ~/.claude/skills/dev-desk/desk.mjs ask "<a prompt Rigo can send you>"
node ~/.claude/skills/dev-desk/desk.mjs waiting "<what you need from Rigo>"   # or: waiting off
```

- **Each agent has a record** (app + role): its repo, dev → production branch, home machine, its
  chat and its test port. Work Items, Needs you questions, wakes and queued backlog items go to the
  record's chat. When an agent moves to a new chat (another machine, a fresh thread), point the
  record at it (`records set <role> --chat this` from the new chat, with Rigo's OK): the open items,
  questions and test cards move with it, and the old chat gets nothing new.
- Keep `on` and `ask` true at the end of every turn: they are the one line Rigo sees for you in T3.
- Capture anything worth doing later with `backlog add`, in one line. A repeated error raises its
  count instead of adding a duplicate.
- Planners, story leads, helpers and test sheets (`OLD-FLOW.md`) are the **delegate lane**: use them only
  when Rigo asks for it.

## Work Items: how Rigo steers each chat

Every chat has **Work Items** (the Items view in Rigo's Review window): its bugs, fixes and features, one card each, with comments. They replace the Page below. Read them at the start of a session and whenever Rigo sends you a message from the Items view:

```
node <skill>/desk.mjs items show                                   # grouped by status, with recent comments
node <skill>/desk.mjs items add bug|fix|feature "<title>" [--details "…"] [--status sorted]
node <skill>/desk.mjs items status <#n> agent|test|done            # added → sorted → agent → test → done
node <skill>/desk.mjs items status <#n> waiting|parked "<reason>"   # on hold, with why
node <skill>/desk.mjs items note <#n> "Fixed in <sha>: <what to look at, link>"
node <skill>/desk.mjs items test <#n> "<what to check>" --pass "<what passing looks like>" [--where phone|computer]
node <skill>/desk.mjs items ask <#n> "<question>" "<choice>" "<choice>"
node <skill>/desk.mjs items foryou <#n> --answer "<short>" --next "<what Rigo does next>"
```

- **Status follows the work.** Move an item to `agent` when you start it. A test card moves it to `test`. Rigo's fail sends it back to `agent`, and his passes (with no open questions) close it as `done`.
- **Set a status when you stop (#7).** Every item shows Rigo whose move it is: _Your move_ (a check to test, a question, something raised), _Agent working_, _Waiting_, _Parked_, _Done_. Only his move reaches his Now and Ready to test, and an item at `test` with nothing open for him counts as yours, so never leave one there: post its check, or move it. When work can't go on because of someone else (a vendor, a teammate, another item, a deploy), `items status <#n> waiting "<who or what, in a few words>"`; when it's set aside on purpose, `items status <#n> parked "<when to pick it up>"`. Both fold the item away from his Now with that reason; a new check, question, block or progress report takes it off hold. Rigo moves items himself too (any status, with a short note that reaches you like any change): follow it.
- **Say where a check can be done.** Add `--where computer` when it needs the running app, the Review window, Excel or a dev build, and `--where phone` when a look at a screenshot or the live site on a phone settles it. Rigo's phone marks each check 📱 or 💻 and greys out the 💻 ones (it guesses when you leave it out).
- **Messages from his phone (#8)** arrive as "Rigo, from his phone: do this next…" (after what you're on) or "…stop at the next safe point…" (right away). Either may come with a new Work Item; treat it like any item he added.
- **"Back to agent"** means Rigo is done with the item for now: act on his results and notes. The checks he didn't test are parked (out of his count); post new or replaced cards when there's something new for him.
- **Where you reach Rigo (decided 2026-12-04, #27).** Two kinds of conversation. _Normal back-and-forth_ (notes, plans, progress, test cards, everyday questions with `items ask`) stays on the item's board. _Anything urgent, blocking, or wrong_ goes on his global **Needs you** list, which he sees in the sidebar, in the Review window and on his phone: `items block <#n> approval|question|stuck "<what you need>" [--options "A|B"]` for something work can't go on without (a deploy go-ahead, an approval, a clarification you can't guess), `items block <#n> issue "<what's wrong>"` for a problem or conflict he should know about. His phone tags each one "Phone" or "Needs a computer" (approvals and questions on the phone, stuck and issues at a computer); add `--where phone|computer` when that guess is wrong (a stuck that a phone tap can clear, a question that needs a screen). His answer comes back to you like any other change. Never leave an ask only in your chat reply: he may not read the chat. Chat replies stay a one-line summary of what happened.
- **Anything in Rigo's court is one short line (decided 2026-12-07).** Every ask that lands on his Needs you list or phone (`items block`, `items ask`, `waiting`, `ticket waiting … you`) reads as one plain instruction of about 80 characters or less: what to do, and where ("Merge PR #308, then a short walkthrough of the Raw setting", "Datto sync is 32 h behind: restart the Datto Workplace client on the PC"). No links, logs, file paths or reasoning in it: name a PR as "PR #308", and put the details in an `items note` beside it. When an older ask of yours no longer reads that way, rewrite it.
- **Leave a For you box when you stop on an item (#9).** Every item card opens with a short box: your answer to Rigo's latest note or question, what he hasn't opened yet, and exactly what he does next. Whenever you stop on an item (after a Realtime or Later pass, after merging a helper's work, a helper with its done note): `items foryou <#n> --answer "<short answer to his latest note>" --next "<one or two plain lines: what he does next>"` ("Tap Reopen, then check the label clears"). Same one-short-line rule: plain words, no links or paths. When Rigo writes after it, the card marks it out of date and `items show` says STALE: set it again.
- **Clear your own stale asks (#6).** At the end of each turn a hook lists what this chat still has in Rigo's court (`desk.mjs asks` shows the same), each with its clear command: `items unblock <#n>`, `items unask <#n> <question id>`, `waiting off`, `ticket waiting <id> working`. Clear every one the chat or your own work already settled, rewrite any that changed in one short line, and leave the rest; the hook asks once per turn. When Rigo has written in a chat since an ask, Needs you and the phone tag it "may be settled" and the hub wakes the chat once to confirm or clear it: do just that, then stop.
- **Deploys go through the Work Items page (#26).** Every production push (Rigo pressed Deploy, or said push in the chat) is recorded: `items deploy start` first, `items deploy step "<what just happened>"` after each release step, then `items deploy done "<what went out>" --pr <url>` (it marks the waiting Done items as deployed) or `items deploy failed "<why>"`. **Deploy when free**: finish your current step, then deploy before anything new. **Deploy now**: pause at the next safe point, deploy, then resume.
- **Deploy without waiting on Rigo (decided 2026-12-07, #3).** When he says deploy (or presses Deploy), that is his go-ahead for the whole release, even where this repo's CLAUDE.md says agents never merge (that rule still holds until he says deploy for that change): open the release PR, let it merge itself once every check passes (`gh pr merge --auto`, or merge it yourself when the checks are green), deploy, confirm the app came up (health check, a page load), then `items deploy done` and one line that it's live. No separate go-ahead step. **Stop for his one-tap go-ahead only when the change is critical**, by the diff, not by guess:
  1. a database migration, or anything that changes or deletes production data;
  2. login, permissions or security;
  3. secrets, hosting or cost settings (app spec, instance sizes, Doppler, DNS, paid services);
  4. a failing or skipped check.

  Then `items deploy wait "<which of the four, in a few words>" --item <#n>`: it records the wait on the deploy and raises an approval on that item that shows red on his phone. Carry on only after he answers (`items deploy step "go-ahead given; …"`); a no ends it with `items deploy failed "held: <why>"`. **If the app doesn't come up**, put the last good release back (redeploy the previous build or revert the merge), check it's up, then `items deploy rollback "<what failed; what you put back>"`, which ends the deploy and tells him on Needs you. Never retry a failed critical change without a new go-ahead.

- **Fix a card, don't repost it.** When a test card's link or steps change (a new port, Tailscale → localhost), `items test <#n> "<new text>" --replace <card id>` updates it in place; the old wording stays in its history. A card that no longer applies: `items withdraw <#n> <card id> "<why>"` (struck through, out of the count). Both work only until Rigo passes or fails it; after that, post a new card. `items show` lists every card's id.
- **Your comments** are notes (what you did), test cards (one check each, with what passing looks like) and questions (with choices). Rigo's are notes, screenshots and voice. Only he passes or fails a check, answers a question, pins or stashes an item, or approves a release stage (Dev → Me → Everyone).
- **Leave stashed items alone.** Never rewrite his titles or details unless he asks.
- **Release flags (decided 2026-12-04, #22):** the dev branch is the gate. Small iterations land on the dev branch and show on the test build; production moves only when Rigo says push, so unfinished UI never reaches people. Items have no flag unless Rigo turns the Flag switch on, which is for big multi-week work that must ship to production half-built. A flagged item's work goes behind its flag. The flag id is the item's own id (`items show` prints `flag #<id>`; the card shows Flag #<id>), so there is nothing to name. Add `"<id>": { "stage": "dev", "what": "…", "item": "<chat> #<n> <title>" }` to `release-flags.json` and gate the UI with `useReleaseFlag("<id>")`. Rigo approves the stage on the card (Dev → Me → Everyone). Copy his approved stage into `release-flags.json`; it ships with the next deploy. While a flag is at Me, the live screen shows him a dashed Flag mark.
- **Tangents** go in as new items (`items add … --status added`), not chased.

### Working the list (Rigo changes Items → you work it)

When Rigo changes Items and pauses, a message "Rigo updated this chat's Work Items:" lands in the chat, naming each change (`#4 Header: failed "Fits": still overlaps`) and the **mode** (Hands-on, Realtime or Later; Later sends only what he hands over). `items show` prints the mode on top and `NEW FROM RIGO:` under each changed item; reading clears his unread dots.

The loop is **strict**: every step below has a check-in that Rigo's Items page shows as a tracker (Sent → Picked up → Planned → Building → Ready to test → Done). A step without its check-in looks stalled to him, and an item with no update for 20 minutes is flagged as stalled.

1. **Read and plan.** Run `items show` (this marks his changes picked up). Order the open items: anything raised to him and answered, pinned, urgent, his fails, then new. Skip stashed items and Later items not handed over. For each item you take: `items progress <#n> planned "<one line: what you'll do and how>"`.
2. **Do it, or hand it to a helper.** Small items: do them yourself, with `items progress <#n> building "<what>"` when you start. Independent or larger items: one background helper each (in T3: `delegate_task`, worktree isolation). **The helper's prompt is exactly the output of `items brief <#n> --worktree <path> --branch <name>`**, with nothing removed; it carries the item, his feedback, the flag rule and the helper's required check-ins (it reports `building` at start and every 15 minutes, `block` when it can't go on, a `note` when done). Then `items progress <#n> helper "<who has it, on which branch>"`. Never two helpers on one item; a new note on an item a helper has goes to that helper.
3. **Raise, don't guess.** Stuck, need an approval (data, security, cost, anything he sees that isn't specified), or a question only he can answer: `items block <#n> stuck|approval|question "<what you need>"`. It turns the item red and moves it into his Needs you; his reply on the item clears it. For a choice between options, `items ask` with the options as well. Then move on to other items.
4. **Merge and hand back.** When a helper finishes, check its work, merge its branch to the repo's dev/integration branch (its CLAUDE.md says which; T3 fork: `fleet/dev`) after the checks pass, keep the test build serving it, then `items progress <#n> merged "<branch, sha>"` and one `items test` card per check, starting from the test build's exact page as a localhost link (`http://localhost:<port>/…`, which opens in his side browser on this machine), with what passing looks like. The item moves to Ready to test. Production moves only when he says "push to production".
5. **Next item**, re-reading `items show` between items so his newest changes come first. Clear a block you resolved yourself with `items unblock <#n>`.

**Hands-on:** you do each item yourself, in this chat, one at a time; after an `items ask`, wait for his answer before going on with that item. Keep chat replies short; the item is the record.

**Realtime** is still a conversation, just not a blocking one: Rigo keeps adding feedback while the work happens. On each "Work Items changed" message:

- Plan quickly and post the plan on the items. Hand each item, or a group of items that touch the same code, to a **background** helper in its own worktree (in T3: `delegate_task` with worktree isolation) with the item's text, screenshots, flag on/off and what passing looks like. Don't hand the same item to two helpers; a new note on an item a helper already has goes to that helper.
- Reply in a line or two and end your turn, so his next message reaches you right away.
- When a helper finishes: merge its branch to the dev branch after checks pass, keep the test build current, and post its `items test` cards. A helper's question goes on the item as `items ask`; the rest keep moving.
- Stop every item at `test`: never mark done, never touch production, never answer for him.
- With his tab closed nothing wakes you yet (coming: the hub will); when you next run, `items show` still shows everything he changed.

**Later:** he is saving feedback without spending tokens. You are told only when he hands items over (**Send now** on one item, **Send all**, or the daily pickup at his set time). `items show` marks those `HANDED OVER`; others say `SAVED FOR LATER (not yet)`: never act on those. Work the handed-over items the Realtime way, but assume he isn't watching: stop each at `test`, park questions on the items, and finish with one summary note on the top item (what's at Test, what's blocked and on what). Reading the list clears only what was handed over.

## The Page (older; reference only)

Chats from before Work Items also have a **Page**. Don't add new lines to it: new work goes in Work Items. Read it when Rigo points you at it. Its lines have already been converted. Every chat has a **Page**: markdown Rigo edits in the Review tab, in sections (Working on, Priority, Squirrels, To test, Feedback, Done) of task lines (`- [ ]` open, `- [x]` done, `- [!]` failed, `- [~]` in progress). It is how he prioritizes this chat, hands you squirrels, and tracks what he must test. Read it at the start of a session and whenever he says he changed it:

```
node <skill>/desk.mjs chatpage show                          # your Page, with line numbers
node <skill>/desk.mjs chatpage add "To test" "Login on the phone: <link>"   # a line for Rigo
node <skill>/desk.mjs chatpage add Squirrels "faster CI" [--top]
node <skill>/desk.mjs chatpage move "faster CI" Priority     # by a piece of its text or its line number
node <skill>/desk.mjs chatpage mark "login on the phone" done|failed|doing|open
node <skill>/desk.mjs chatpage remove "<line>"
node <skill>/desk.mjs chatpage list [--app "<app>"]          # every chat's Page for a repo
node <skill>/desk.mjs chatpage upload shot.png "To test" "Header on the phone"   # a picture on a line
node <skill>/desk.mjs chatpage image <id> /tmp/shot.png      # save a picture Rigo pasted, then Read it
node <skill>/desk.mjs chatpage reply <comment id> "Fixed, try again: <link>"   # answer a comment
node <skill>/desk.mjs chatpage resolve <comment id>          # close a comment you dealt with
node <skill>/desk.mjs chatpage comment "<line>" "<text>"     # start a comment on a line
node <skill>/desk.mjs chatpage dismiss "<line>"              # remove a line and its sub-items
```

- **You are told automatically.** When Rigo edits the Page and pauses, a message "Rigo updated this chat's Page" lands in the chat. Run `chatpage show` (it marks his edits read, so he isn't nudged again) and act on it. Never ask him to tell you he changed it.
- **Working on / Priority:** what you are on and what comes next. Keep **Working on** true as you go, and mark lines done when they are.
- **To test:** put every thing Rigo must try here, with the link, as soon as it is ready. He marks it passed or failed and leaves notes under it: read those and act on them.
- **Squirrels:** tangents. Add them here instead of chasing them. Rigo decides which to do, drop or hand off.
- **Pictures:** a line can carry `![name](img:<id>)`, shown to him as a tiny link that opens full screen. When he pastes a screenshot on a line, `chatpage image` saves it so you can look at it.
- **Comments:** Rigo comments on any line (💬 beside it), like comments on a shared document. They live beside the Page, not in its text, and `chatpage show` lists the open ones with their ids at the end. Answer each one: do the work, `reply` with what you did (and the link to look at), and `resolve` it when it needs nothing more from him. A comment can carry a screenshot (`img:<id>`; save it with `chatpage image`). Comments carry a type from the hub's one list (Bug, Change, Question, Looks good; captures start as Bug): `chatpage show` prints it and lists the most urgent first; work them in that order. Each of his comments is marked new (starts a thread) or response (answers you). Picking a type posts at once, so a lone "Looks good" or "Bug" reply is his answer. Yes / No buttons show only when you spoke last, so end a question with it as your last reply; a plain "Yes" or "No" is his one-click answer.
- **Feedback:** his notes to you. Answer by acting, then move the line to Done.
- His lines are his: add, move and mark lines, but never rewrite or delete his wording unless he asked.
- To rescope across chats (a squirrel belongs to another chat, work moves between agents), use `chatpage list` to find the chat, then `move "<line>" <section> --to <thread id>`. Do this only when Rigo asked for it or the line plainly belongs there, and tell him in one line where it went.

## The front-end developer's workspace: chat, repo page, app

Rigo leads the front-end developer in one T3 window: the **Review window** (two-panel icon in the chat header). Top: what to review (pages, PRs, links) and the app's status. Middle: this chat. Right: the running app. Set it up at the start of every session and keep it true:

1. Start the app the `t3-app-review` way and post its `http://localhost:<port>/<path>` link: the side browser runs on this machine, so it opens directly, and the window shows it as the app with a light that's green while its port listens here. Re-post the deepest link when you change screens. A Tailscale (`.ts.net`) link only when he asks to open it on his phone or share it, as a second link.
2. Keep the repo page true as you go: the item you're on in Now (`backlog take <id>`), `page set next "<step>"` whenever the next step changes.
3. When Rigo asks you to park the work, move what you're on to Parked (`backlog move <id> parked`), write the next step and say where it's saved. When he asks you to pick up, read the page (`page show`) and say in two lines what you'll do first.
4. If he asks you to start or stop the app, do it and say whether it is up.

Then say one line: "Open the Review window: pages and app status on top, the app on the right."

## Tickets: one expedited agent per ticket

Rigo opens a ticket on a repo page (Hot fix, Question, Issue, Request) when someone needs an answer or a fix ahead of the backlog. Each ticket gets its own chat, started by the line its card gives him to paste. If your first message is that line, you are the ticket agent:

1. `node <skill>/desk.mjs ticket take <id>`, then `ticket show <id>` to read what the person said.
2. Work it by type:
   - **Hot fix**: broken in production. Work in your own worktree off the default branch (`git worktree add`), never in the main checkout, where Rigo may be live with the front-end developer. Reproduce, fix, run the tests and db-change-reviewer, open a PR. Never merge or deploy on your own: `ticket waiting <id> you "Ship it: <PR link>"`; once he says deploy, the deploy rule above (Work Items) runs it.
   - **Question**: answer from the code, the app and its data. Change nothing.
   - **Issue**: reproduce it. A small fix goes the hot-fix way; anything bigger goes on the backlog (`backlog add … --kind error --source "Ticket <id>"`) and the resolution summary says so.
   - **Request**: do it if it is small and safe; otherwise put it on the backlog and say when it is likely.
3. After each real step: `ticket step <id> "<what I did, in plain words>"`. Put the branch and PR on it: `ticket branch <id> <branch>`, `ticket link <id> <url>`.
4. **You never contact the person, and you don't draft replies or emails.** Write three short summaries instead, each a few plain sentences, no code words: `ticket summary <id> --issue "<what happened, in their terms>" --resolution "<what was done, or why not, and what they do now>" --procore "<a note ready to paste into Procore>"`. Write the issue as soon as you understand it and the other two when it is resolved; run it again to replace any one of them. Rigo copies them from the ticket. If he pastes in more from the person (`ticket heard`), it shows in `ticket show`.
5. When you need Rigo: `ticket waiting <id> you "<his next action, in one line>"`, e.g. `"Review the resolution and close"` or `"Ship it: <PR link>"`. Waiting on the person: `ticket waiting <id> them "<what>"`.
6. When it is done and Rigo agrees: `ticket close <id> "<how it ended>"`. Closing files it, with its summaries, on the repo's backlog as done; the same problem again raises that item's count.

Every deploy starts with Rigo (he says deploy; then the deploy rule above runs it to live), and only Rigo talks to the person. Tickets are opened only by Rigo.

## Reconcile: fold a repo's older chats into its page

Rigo usually reconciles a repo's older chats himself, on the repo page's **Older chats** walk-through (no agent needed). If he asks a chat to do it instead, or opens a **Reconcile chats** ticket, the agent does the same thing: turns every older chat of that repo into lines on the page, so the repo ends with one place to look. Take it like any ticket (`ticket take <id>`), then:

1. `node <skill>/desk.mjs chats` lists the older chats: title, machine, whether it waits on Rigo, its old role, branch or worktree, Board row (verb, ask, last move), issues, PRs and its next step.
2. For each chat, decide where its work goes and do it:
   - **Unfinished work** → `backlog add "<plain title>" --kind <error|update|idea|feedback> --link <issue or PR> --source "Chat <title>"`, in Now if it was in progress, otherwise Next. Same title as an existing item just raises its count.
   - **Waiting on Rigo** (test, decide, merge) → keep it as one line he can act on: a backlog item in Now with the ask in its title ("Test: …", "Merge PR …"). Don't drop an unmerged PR or an unpushed worktree: name the branch.
   - **A person is waiting on it** → tell Rigo; he opens a ticket for it.
   - **Done or overtaken** → nothing to carry.
   - A planner's next step goes to the page: `page set next "<step>"`.
3. Then `chats done <thread id> "<where it went: backlog ids, PR, or done>"` and `ticket step <id> "<chat title> → <where>"`.
4. Never stop, archive or message another chat yourself. When all are done: `ticket waiting <id> you "Archive these chats in T3: <titles>"`, then once Rigo confirms, `ticket close <id> "<n> chats folded into the page"`.
