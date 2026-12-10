---
name: dev-desk
description: Repo pages on the T3 fleet hub - each repo's About, Objectives, backlog, the three repo agents (front-end developer, developer, maintenance), Project and Monitoring threads, tickets, the front-end workspace (chat, repo page, app) and reconciling older chats. Use when you are a repo agent or ticket agent, when asked about a repo's page, backlog or tickets, or when filing a bug, idea or feedback for a repo.
---

# Repo pages (T3 Code fleet fork)

Each repo has one page on the fleet hub (`https://<hub>/fleet/project?app=<app>`, all repos at `/fleet/repos`): About, Objectives, one backlog (Now, Next, Later, Parked, Done), tickets, and three agents. Agents read and change it with `node ~/.claude/skills/dev-desk/desk.mjs` (the commands below). The hub never contacts anyone outside, and Rigo starts every deploy.

The old Desk flow (planners, story leads, work chats, test sheets) is retired (#68). A chat that still acts as one moves its open work onto its Work Items or the repo's backlog.

## Repo pages and the three repo agents (default way of working)

Each app has a **repo page** on the hub (`<hub>/fleet/project?app=<app>`): About (vision, goals),
Objectives (Now / Next / Later, shown as "Goals by horizon"), and one **backlog** (errors, updates,
feedback, ideas), shown as the page's **Work** list with the next long-lead step on top (Later,
Parked and Done start folded). Project info lives there, not in the repo and not in GitHub issues. `docs/PROJECT.md` keeps only architecture and build knowledge.

Three agents per app; each records itself once with `role <frontend|developer|maintenance> --app "<app>"`:

| Role                              | Does                                                                                                                                                                       | Doesn't                                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **frontend** (Rigo leads it live) | works directly in Rigo's chat: designs, iterates, takes his feedback; keeps the Work list's Now lane current; when he switches away, parks the work and sets the next step | route him to a planner, ask him to file things, make a test sheet (retired: checks are test cards on the item) |
| **developer** (background)        | takes items Rigo or the frontend agent put in Now for it: refines, tests, opens PRs; hands back to the frontend agent                                                      | start an item nobody put in Now                                                                                |
| **maintenance** (background)      | triages errors, dependency and platform updates; files them on the backlog; fixes small items as PRs                                                                       | product changes without Rigo's OK                                                                              |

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
node ~/.claude/skills/dev-desk/desk.mjs waiting "<what you need from Rigo>"   # or: waiting off. Only for chats without Work Items; with items, use items block
```

- **Each agent has a record** (app + role): its repo, dev → production branch, home machine, its
  chat and its test port. Work Items, Needs you questions, wakes and queued backlog items go to the
  record's chat. When an agent moves to a new chat (another machine, a fresh thread), point the
  record at it (`records set <role> --chat this` from the new chat, with Rigo's OK): the open items,
  questions and test cards move with it, and the old chat gets nothing new.
- Keep `on` and `ask` true at the end of every turn: they are the one line Rigo sees for you in T3.
- Capture anything worth doing later with `backlog add`, in one line. A repeated error raises its
  count instead of adding a duplicate.
- Helpers are for Work Items in Realtime and Later mode (below); otherwise work directly in the
  chat. Test sheets are retired (2026-12-09): every check is a test card on the Work Item
  (`items test`).

## Work Items: how Rigo steers each chat

Every chat has **Work Items** (the Items view in Rigo's Review window): its bugs, fixes and features, one card each, with comments. They replace the older per-chat Page. Read them at the start of a session and whenever Rigo sends you a message from the Items view:

```
node <skill>/desk.mjs items show                                   # grouped by status, with recent comments
node <skill>/desk.mjs items add bug|fix|feature "<title>" [--details "…"] [--status sorted]
node <skill>/desk.mjs items status <#n> agent|test|done            # added → sorted → agent → test → done
node <skill>/desk.mjs items status <#n> waiting|parked "<reason>"   # on hold, with why
node <skill>/desk.mjs items note <#n> "Fixed in <sha>: <what to look at, link>"
node <skill>/desk.mjs items test <#n> "<what to check>" --build <sha> --preview <url> --pass "<what passing looks like>" [--where phone|computer]
node <skill>/desk.mjs items ask <#n> "<question>" "<choice>" "<choice>"
node <skill>/desk.mjs items foryou <#n> --answer "<short>" --next "<what Rigo does next>"
```

- **Status follows the work.** Move an item to `agent` when you start it. A test card moves it to `test`. Rigo's fail sends it back to `agent`, and his passes (with no open questions) close it as `done`.
- **Set a status when you stop (#7).** Every item shows Rigo whose move it is: _Your move_ (a check to test, a question, something raised), _Agent working_, _Waiting_, _Parked_, _Done_. Only his move reaches his Now and Ready to test, and an item at `test` with nothing open for him counts as yours, so never leave one there: post its check, or move it. When work can't go on because of someone else (a vendor, a teammate, another item, a deploy), `items status <#n> waiting "<who or what, in a few words>"`; when it's set aside on purpose, `items status <#n> parked "<when to pick it up>"`. Both fold the item away from his Now with that reason; a new check, question, block or progress report takes it off hold. Rigo moves items himself too (any status, with a short note that reaches you like any change): follow it.
- **Say where a check can be done.** Add `--where computer` when it needs the running app, the Review window, Excel or a dev build, and `--where phone` when a look at a screenshot or the live site on a phone settles it. Rigo's phone marks each check 📱 or 💻 and greys out the 💻 ones (it guesses when you leave it out).
- **Messages from his phone (#8)** arrive as "Rigo, from his phone: do this next…" (after what you're on) or "…stop at the next safe point…" (right away). Either may come with a new Work Item; treat it like any item he added.
- **"Back to agent"** means Rigo is done with the item for now: act on his results and notes. The checks he didn't test are parked (out of his count); post new or replaced cards when there's something new for him.
- **Where you reach Rigo (decided 2026-12-04, #27).** Two kinds of conversation. _Normal back-and-forth_ (notes, plans, progress, test cards, everyday questions with `items ask`) stays on the item's board. _Anything urgent, blocking, or wrong_ goes on his global **Needs you** list, which he sees in the sidebar, in the Review window and on his phone: `items block <#n> approval|question|stuck "<what you need>" [--options "A|B"]` for something work can't go on without (a deploy go-ahead, an approval, a clarification you can't guess), `items block <#n> issue "<what's wrong>"` for a problem or conflict he should know about. His phone tags each one "Phone" or "Needs a computer" (approvals and questions on the phone, stuck and issues at a computer); add `--where phone|computer` when that guess is wrong (a stuck that a phone tap can clear, a question that needs a screen). His answer comes back to you like any other change. **A decision made anywhere (a doc comment, chat, phone) is written on its item before anyone acts on it (#75):** `items decided <#n> "<decision>" --source "<where Rigo said it>"`. It shows as a Decided entry on the item and in its history; when Rigo answers a question or an approval on the item, the hub records his answer as one for you. The item, not a chat, is the record: read its Decided entries (`items show` prints them as DECIDED) before acting on the item, and follow them over anything said in a chat. Never leave an ask only in your chat reply: he may not read the chat. **You own these notifications (decided 2026-12-09, #54):** file each question the moment you ask it, and clear it yourself as soon as he answers, wherever he answered (chat, item or phone). A test card or an approval you already filed needs nothing more. If a reply only suggests something and needs no answer, `asks none`. If your turn ends with questions you didn't file, the end-of-turn check sends you back once; if you still file nothing, it puts them on his Needs you list as they are ("From chat"), and they're yours to clear. Chat replies stay a one-line summary of what happened.
- **Anything in Rigo's court is one short line (decided 2026-12-07).** Every ask that lands on his Needs you list or phone (`items block`, `items ask`, `waiting`, `ticket waiting … you`) reads as one plain instruction of about 80 characters or less: what to do, and where ("Approve release batch #4 (Raw setting export)", "Datto sync is 32 h behind: restart the Datto Workplace client on the PC"). No links, logs, file paths or reasoning in it: put the details in an `items note` beside it. When an older ask of yours no longer reads that way, rewrite it.
- **Leave a For you box when you stop on an item (#9).** Every item card opens with a short box: your answer to Rigo's latest note or question, what he hasn't opened yet, and exactly what he does next. Whenever you stop on an item (after a Realtime or Later pass, after merging a helper's work, a helper with its done note): `items foryou <#n> --answer "<short answer to his latest note>" --next "<one or two plain lines: what he does next>"` ("Tap Reopen, then check the label clears"). Same one-short-line rule: plain words, no links or paths. When Rigo writes after it, the card marks it out of date and `items show` says STALE: set it again.
- **Clear your own stale asks (#6).** At the end of each turn a hook lists what this chat still has in Rigo's court (`desk.mjs asks` shows the same), each with its clear command: `items unblock <#n>`, `items unask <#n> <question id>`, `waiting off`, `ticket waiting <id> working`. Clear every one the chat or your own work already settled, rewrite any that changed in one short line, and leave the rest; the hook asks once per turn. When Rigo has written in a chat since an ask, Needs you and the phone tag it "may be settled" and the hub wakes the chat once to confirm or clear it: do just that, then stop.
- **Deploys go through the Work Items page (#26).** Every production push (under a release batch Rigo approved) is recorded: `items deploy start` first, `items deploy step "<what just happened>"` after each release step, then `items deploy done "<what went out>" --pr <url>` (it marks the batch's items as deployed, and only those) or `items deploy failed "<why>"`. The release report you give Rigo lists each item, its merge commit, and whether it is now live or still only on the preview, checked against the build production runs. **Deploy when free**: finish your current step, then deploy before anything new. **Deploy now**: pause at the next safe point, deploy, then resume.
- **A deploy is one release batch Rigo approved (decided 2026-12-10, #68).** Saying deploy in the chat is not enough on its own: propose the batch and he taps Approve (or presses Deploy, which approves your proposed batch). Once a batch is approved, that is his go-ahead for that release, even where this repo's CLAUDE.md says agents never merge: open the release PR, let it merge itself once every check passes (`gh pr merge --auto`, or merge it yourself when the checks are green), deploy, confirm the app came up (health check, a page load), then `items deploy done` and one line that it's live. No second go-ahead. **Stop for his one-tap go-ahead only when the change is critical**, by the diff, not by guess:
  1. a database migration, or anything that changes or deletes production data;
  2. login, permissions or security;
  3. secrets, hosting or cost settings (app spec, instance sizes, Doppler, DNS, paid services);
  4. a failing or skipped check.

  Then `items deploy wait "<which of the four, in a few words>" --item <#n>`: it records the wait on the deploy and raises an approval on that item that shows red on his phone. Carry on only after he answers (`items deploy step "go-ahead given; …"`); a no ends it with `items deploy failed "held: <why>"`. **If the app doesn't come up**, put the last good release back (redeploy the previous build or revert the merge), check it's up, then `items deploy rollback "<what failed; what you put back>"`, which ends the deploy and tells him on Needs you. Never retry a failed critical change without a new go-ahead.

- **Every card names its build and preview (#82).** `--build` is the commit the preview serves, `--preview` the preview's exact page. The hub refuses a card without either, and refuses a production link (the live hub, an app's live site, any public host) unless the item went out in a deployed release batch.
- **Fix a card, don't repost it.** When a test card's link or steps change (a new port, Tailscale → localhost), `items test <#n> "<new text>" --replace <card id>` updates it in place; the old wording stays in its history. A card that no longer applies: `items withdraw <#n> <card id> "<why>"` (struck through, out of the count). Both work only until Rigo passes or fails it; after that, post a new card. `items show` lists every card's id.
- **Your comments** are notes (what you did), test cards (one check each, with what passing looks like) and questions (with choices). Rigo's are notes, screenshots and voice. Only he passes or fails a check, answers a question, pins or stashes an item, or approves a release stage (Dev → Me → Everyone).
- **Leave stashed items alone.** Never rewrite his titles or details unless he asks.
- **Release flags: every item ships behind its own flag (contract decision 4, Rigo 2026-12-10, #69; replaces the opt-in rule of #22).** Each item merges into the dev branch behind its flag, off on live by default. The preview is a dev build, so it shows every flag on. A release cuts a branch from the dev branch at one commit with only the batch's passed items' flags turned on, so unpassed work rides along dark (Release life cycle). The flag id is the item's own id (`items show` prints `flag #<id>`; the card shows Flag #<id>). Add `"<id>": { "stage": "dev", "what": "…", "item": "<chat> #<n> <title>" }` to `release-flags.json` and gate what the change touches with `useReleaseFlag("<id>")` (a repo without `release-flags.json` uses its own flag, off on live by default). Rigo can still take a flag to Me on the card (live for him only, with a dashed Flag mark); copy his stage into `release-flags.json`.
  - **Items that can't sit behind a flag** (a schema change, a shared refactor) are named in the plan: `items flag <#n> none "<why>"` (`items flag <#n> flagged` takes it back). An item Rigo switched the flag off on counts the same. Once such an item is on the dev branch, it blocks every release batch (propose, approve, Deploy and `deploy start` are refused) until it passes, or its merge is reverted from the dev branch and you record it: `items flag <#n> reverted`. Keep such items small and test them first.
- **Tangents** go in as new items (`items add … --status added`), not chased.

### Working the list (Rigo changes Items → you work it)

When Rigo changes Items and pauses, a message "Rigo updated this chat's Work Items:" lands in the chat, naming each change (`#4 Header: failed "Fits": still overlaps`) and the **mode** (Hands-on, Realtime or Later; Later sends only what he hands over). `items show` prints the mode on top and `NEW FROM RIGO:` under each changed item; reading clears his unread dots.

The loop is **strict**: every step below has a check-in that Rigo's Items page shows as a tracker (Sent → Picked up → Planned → Building → Ready to test → Done). A step without its check-in looks stalled. When a helper misses its check-ins for 20 minutes the hub wakes you, the dev thread, with a "Hub check: a helper stopped checking in" message: look at the helper's chat, then restart it, hand the item to a new helper, raise what it waits on (`items block`), or note its merge. Rigo is flagged on Needs you only if the item is still quiet 20 minutes after that.

1. **Read and plan.** Run `items show` (this marks his changes picked up) and read each item's DECIDED lines first: they are his decisions, wherever he made them (#75). Order the open items: anything raised to him and answered, pinned, urgent, his fails, then new. Skip stashed items and Later items not handed over. For each item you take: `items progress <#n> planned "<one line: what you'll do and how>"`.
2. **Do it, or hand it to a helper.** Fast path: a small UI change (copy, styling or layout on one screen; no data, API or logic) skips the helper. Make it on the dev branch yourself, refresh the preview and post the card in the same turn. Other small items: do them yourself, with `items progress <#n> building "<what>"` when you start. Independent or larger items: one background helper each (in T3: `delegate_task`, worktree isolation, in the background), so the helper is this chat's child and its result comes back here. Never start a helper with `t3_thread_launch` or as a new top-level chat: those never report back (Rigo, 2026-12-10; #68 and #70 sat merged unnoticed). **The helper's prompt is exactly the output of `items brief <#n> --worktree <path> --branch <its branch> [--dev <dev branch>]`**, with nothing removed; it carries the item, his feedback, the flag rule and the helper's required check-ins (`building` at start and every 15 minutes, `block` when it can't go on, a `Merged into the dev branch at <sha>` note when done). Then `items progress <#n> helper "<who has it, on which branch>"`. Never two helpers on one item; a new note on an item a helper has goes to that helper. The hub records each item's helper chat from its check-ins and shows it on the item (`items show`: `helper chat <id>`; the card: Built by helper chat …). Don't wait on a helper, and start queued items without waiting on answers about earlier ones.
3. **Raise, don't guess.** Stuck, need an approval (data, security, cost, anything he sees that isn't specified), or a question only he can answer: `items block <#n> stuck|approval|question "<what you need>"`. It turns the item red and moves it into his Needs you; his reply on the item clears it. For a choice between options, `items ask` with the options as well. Then move on to other items.
4. **Preview and hand back.** A helper merges its own work into the dev branch and leaves a `Merged into the dev branch at <sha>` note. The hub wakes you with it (`[Hub] Helper finished #n …`), and likewise when a helper blocks (`[Hub] Helper blocked on #n …`: decide it if it's yours, else file it for Rigo; a helper's question arrives as `[Hub] Helper question on #n`, below) or misses check-ins for 20 minutes; each wake shows on the item's Activity. Then you refresh the preview (below) so it serves that sha, `items progress <#n> merged "<sha>"`, and post one `items test` card per check, starting from the preview's exact page (`--build <that sha> --preview <the page>`), with what passing looks like. The item moves to Ready to test. Nothing goes to production until Rigo approves a release batch (Release life cycle, below).
5. **A failed card goes back to the same helper (#85, Rigo 2026-12-10).** When Rigo fails a card on an item a helper built, the hub wakes you with `[Hub] Rigo failed a check on #n`: the card, what passing looks like, his whole note, his screenshots and the helper chat that built it. Send the fix to that same chat: its brief is `items brief <#n> --fix` (the failure, the card, what passing looks like, the item's history, then the usual rules), sent to it as a follow-up message (in T3: `t3_thread_send` to that helper chat; this is the one case where a re-check goes back to the same child rather than a new delegate). Then `items progress <#n> helper "back with <chat> for the fix"`. If the wake says that chat is gone or archived, start a fresh background helper with the same `items brief <#n> --fix` output (it carries the history). Items you built yourself: fix them yourself.
6. **Next item**, re-reading `items show` between items so his newest changes come first. Clear a block you resolved yourself with `items unblock <#n>`.

**Hands-on:** you do each item yourself, in this chat, one at a time; after an `items ask`, wait for his answer before going on with that item. Keep chat replies short; the item is the record.

**Realtime** is still a conversation, just not a blocking one: Rigo keeps adding feedback while the work happens. On each "Work Items changed" message:

- You only plan. Post the plan on the items and hand each item, or a group of items that touch the same code, to a **background** helper in its own worktree (`items brief`, step 2). Don't hand the same item to two helpers; a new note on an item a helper already has goes to that helper.
- Reply in a line or two and end your turn, so his next message reaches you right away. Never block waiting on a helper; queued items start without waiting on answers about earlier ones.
- Helpers build, run the checks and merge into the dev branch; they never deploy or post test cards. When one reports merged, refresh the preview and post its `items test` cards. A helper's question comes to you first, never straight to Rigo (#74): its `items ask` or `items block … question` waits on you (`items show` marks it HELPER QUESTION) and stays off his Needs you, and the hub wakes you with the whole question (`[Hub] Helper question on #n`). Decide it yourself when it's yours (`items answer <#n> <question id> "<answer>"`, or `items unblock <#n>` for a raised one) and tell the helper; escalate only his calls (scope, security, cost, data, anything a user sees) with `items escalate <#n> <question id>|block`, which puts it on his Needs you as it stands. A helper's approval to deploy or release is refused: helpers never ask to deploy (a release helper is handed an already approved batch, Release life cycle). The rest keep moving.
- Stop every item at `test`: never mark done, never deploy on your own, never answer for him.
- The hub wakes you for his changes, a helper's merge or block, and a stalled helper, even with his tab closed; `items show` always shows everything that changed.

**Later:** he is saving feedback without spending tokens. You are told only when he hands items over (**Send now** on one item, **Send all**, or the daily pickup at his set time). `items show` marks those `HANDED OVER`; others say `SAVED FOR LATER (not yet)`: never act on those. Work the handed-over items the Realtime way (helpers merge, you post cards on the preview), but assume he isn't watching: stop each at `test`, park questions on the items, and finish with one summary note on the top item (what's at Test, what's blocked and on what). Reading the list clears only what was handed over.

## Release life cycle

Each repo's agent chat (front-end developer, developer, maintenance) is that repo's **dev thread**: it owns the repo's dev branch, its preview and its releases. A ticket chat is its own dev thread, with its own dev branch, preview and batch (Tickets, below).

- **The dev thread merges and releases on its own (decided 2026-12-10).** Never ask Rigo to review or merge a PR. His only touchpoints are the test cards on the preview and the one Deploy or Approve tap on a batch. Every release report lists each item with its merge commit and whether it is live (in the build production runs) or only on the preview.
- **Helpers merge into the dev branch only** (pull, merge, push; on a rejected push, pull and retry; never force). They don't deploy, release or post test cards, and don't message the dev thread: their merge note or block wakes it through the hub (#72). The one exception is a **release helper** (#84, below): it deploys exactly the approved batch the dev thread handed it, and nothing else. **A chat acts only as itself (#86):** `--chat <dev thread>` names whose items you write to; your own chat is always the one that acts. `--as` naming another chat is refused, and the hub refuses a write naming a chat other than the one that sent it, and a release hand-off from anyone but the dev thread.
- **The preview** is the repo's running app from the dev branch on its home machine, linked as `localhost` on that machine, over Tailscale only when Rigo asks for his phone or to share it (the `t3-app-review` skill). Refresh it after each merge, then post the test cards pointing at it.
- **A deploy is one release batch Rigo approved, shipped from its release branch: the dev branch at one commit with only the batch's flags on.** Only the dev thread proposes and deploys it, and the hub enforces it (#65, #68, #69):
  1. The dev thread proposes when passed items are waiting: `items release propose --items 61,62,63 "<one line: what goes out>"`. The hub flags items that haven't passed. The batch shows on Rigo's Needs you list and phone as "Release batch … waiting for your approval".
  2. Rigo approves or declines it (Needs you, phone or the chat's Deploys view; only from the hub's own page, never an agent). Pressing **Deploy** approves the batch you proposed and nothing else; with none proposed it makes a batch of his passed items only. A proposal carrying an unpassed item waits for his Approve. `items release show` lists batches with their ids; `items release withdraw <#>` takes one back.
  3. `items deploy start` is refused without an approved, unused batch of this chat; it binds the deploy to it (`--batch <#>` to pick one). The hub releases one batch per repo at a time: if another chat on the repo is deploying, wait, then rebuild your batch on the live commit before it goes out. Release scripts (`fleet/deploy-hub.sh`, `build-server.sh`, `update-machines.sh`) need `--batch <id>` (or `T3_RELEASE_BATCH`) and check the hub themselves.
  4. **Cut the release branch** (#69): from the dev thread's checkout, `items release cut <batch #>` makes `release/b<#>-<id>` from the dev branch's HEAD (`--at <commit>` for another) plus one commit that sets the batch's flags to `everyone` in `release-flags.json`, pushes it and records it on the batch. Nothing is checked out, so the dev branch keeps taking merges. Run the release from a checkout of that branch (`git worktree add <path> <branch>`); the hub deploy and server build scripts refuse any other commit. A fix found during the release is committed on the release branch (and deployed from there).
  5. **Hand the deploy to a release helper (#84, Rigo 2026-12-10)** so the dev thread is never blocked: start a background child (in T3: `delegate_task`, background) whose prompt is exactly `items brief release <batch #> [--worktree <path>]` (the batch id, its release branch and commit, this repo's release steps, and what it must never do: deploy anything else, change code, merge, ask for approval). Once its chat exists, `items release hand <batch #> --helper <its thread id>` records it on the batch; from then on the guard and the hub let that chat, and only it, run the release scripts with `--batch <id>`, push the release branch or commit to the deploy branch, and run `items deploy start --batch <id>` / `step` / `done` / `failed` / `rollback` for that batch. Any other batch, no batch, or another chat stays blocked. You can still deploy a small batch yourself. A release fix goes back to you (the helper changes no code); a critical change that needs Rigo's go-ahead: the helper stops and reports, and you raise `items deploy wait`.
  6. `items deploy done` marks the batch used and only its items deployed; a failed or rolled-back deploy hands it back for a retry. A critical change still holds with `items deploy wait` (dev thread only). **Deployed notice:** on `done` Rigo gets a "Deployed" FYI on Needs you (and his phone) that clears once he has seen it (the page visible and the row on screen a few seconds, #87), and when the release helper finished it the hub wakes you with `[Hub] Deployed: …` listing each item and the commit it merged at; check it from the system, then do step 7.
  7. **After the deploy, on the dev branch:** merge the release branch back in (it carries any release fix, and keeps the production branch an ancestor of the dev branch), then remove the shipped flags in **one cleanup commit**: each flag's `release-flags.json` entry and its gates, keeping the on path. `items release cleanup <batch #>` lists the flags and where the code checks them. The cleanup goes to the preview like any merge.
  8. When the batch step can't run (the dev thread can't propose, the hub was down), only Rigo can override, with **Override…** on the Deploys view: it approves his passed items at once and is logged as an override. Agents never override; while the hub is down, wait and tell him what's waiting.

  Every propose, approval, decline, override and deploy is logged on the batch with who and when. A Bash guard hook (installed by `install-client.sh`) blocks, without an approved batch of this chat: the fleet release scripts, `items deploy start`, `gh pr merge`, a push to `main`/`master` (an app deploys on push) and `doctl apps create-deployment|update|create`. It always blocks `items status <n> done` (Rigo marks Done), approving a batch, `git push --force` and work-destroying git (`git clean`, `git checkout -- .`, `git restore .`, `git branch -D`). `fleet/install-client.sh --check` and `--skills-only` always run; reinstalling or rolling back the client is allowed under an approved batch and for an hour after one deploys. A helper's own chat holds no batch, so it can't release; a release helper can release only the batch handed to it (#84).

- Each repo's own preview address and release steps live in that repo's `AGENTS.md` / `CLAUDE.md` (the Dev platform's: the fleet section of t3code's `AGENTS.md`).
- **After each release report, the dev thread runs the auditor** (below) as a Codex child (`delegate_task`, Codex, background) with the prompt "Run an auditor pass: follow ~/.claude/skills/dev-desk/AUDITOR.md." It also runs hourly as a scheduled task.

## Auditor: holding the agents to what they say (#80)

One fleet-wide **auditor** (not per repo) checks what agents said against what happened: merge shas and "it's live" claims against git and the live build, the release contract (batches, only Rigo marks Done, asks filed on items, cards on the preview), promises made in replies, silent helpers, and rule drift. It runs on **Codex** in a fresh session, hourly (a T3 scheduled task) and after each release report, following `AUDITOR.md` beside this file.

- **Read-only.** It records itself with `role auditor` (no `--app`), reads with `audit context`, and its one write is `audit finding`. It never edits, merges, deploys, messages a chat or answers for Rigo; the hub refuses its Work Items writes.
- **Findings** go on the hub's **Accountability** list (`<hub>/fleet/accountability`) with their evidence and origin, stamped actor `auditor`: never Rigo, never the audited agent. The same origin and claim again only counts again.
- **Contract breaks and false claims** also go on Rigo's Needs you list and phone at once; unkept promises, drift and notes stay on the list. Rigo marks each **Resolved** or **Wrong** (wrong tunes the auditor); resolving clears its Needs you entry.
- **A finding about your chat:** fix what it names (post the missing card, file the ask, correct the claim in an `items note`), then tell Rigo in one line. Don't argue with the auditor or close its findings; only Rigo does.
- The Friday review reads `GET <hub>/fleet/accountability/summary?since=<iso>` (counts by chat, rule and severity).

```sh
node <skill>/desk.mjs role auditor
node <skill>/desk.mjs audit context [--since <iso>] [--repo <t3code checkout>]   # one JSON bundle; records the run
node <skill>/desk.mjs audit finding <contract-break|false-claim|unkept-promise|drift|note> "<one line>" --evidence "<cmd/result or file:line>" --origin <repo#n or chat id> [--chat <audited chat id>] [--rule "<a few words>"]
node <skill>/desk.mjs audit list                      # open findings
node <skill>/desk.mjs audit summary [--since <iso>]
```

## Pictures

When Rigo pastes a screenshot on a Work Item, `items show` lists its id. Save it with `node <skill>/desk.mjs image <id> /tmp/shot.png`, then Read the file. (The older per-chat Page is retired; its lines were converted to Work Items.)

## The front-end developer's workspace: chat, repo page, app

Rigo leads the front-end developer in one T3 window: the **Review window** (two-panel icon in the chat header). Top: what to review (pages, PRs, links) and the app's status. Middle: this chat. Right: the running app. Set it up at the start of every session and keep it true:

1. Start the app the `t3-app-review` way and post its `http://localhost:<port>/<path>` link: the side browser runs on this machine, so it opens directly, and the window shows it as the app with a light that's green while its port listens here. Re-post the deepest link when you change screens. A Tailscale (`.ts.net`) link only when he asks to open it on his phone or share it, as a second link.
2. Keep the repo page true as you go: the item you're on in Now (`backlog take <id>`), `page set next "<step>"` whenever the next step changes.
3. When Rigo asks you to park the work, move what you're on to Parked (`backlog move <id> parked`), write the next step and say where it's saved. When he asks you to pick up, read the page (`page show`) and say in two lines what you'll do first.
4. If he asks you to start or stop the app, do it and say whether it is up.

Then say one line: "Open the Review window: pages and app status on top, the app on the right."

## Support agent: short-term fixes (#32)

Besides the three standing agents, a repo has **Support** chats: short-term fixers for a ticket or a one-off fix. A ticket's chat becomes one when it takes the ticket; any other one-off chat on a repo runs `node <skill>/desk.mjs role support --app "<app>"` at its start (Rigo can also pick Support in a chat's type dropdown on the repo page). A Support chat does its one job, puts anything left over on the backlog, and asks Rigo to archive it. The audit flags one still open after a week.

## Project and Monitoring threads (#71)

Two more chat types on a repo page, started from its **Project and monitoring** section (each has a start link that fills in the first message). Like Support they are typed chats off the roster: no record, no dev branch, no preview, no batch of their own.

| Type           | Is                                                                                               | Does                                                                                                                                                                                                                                                                                                                                            | Never                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **project**    | one chat per feature go-live: `role project --app "<app>" --feature "<feature>"`                 | owns the go-live checklist, its dates, which Work Items and release batches the feature needs, and readiness beyond code (who is trained, what is announced, data loaded, support ready); keeps **one status line** (`on "<where the go-live stands>"`) true at the end of every turn; puts gaps on the backlog or asks the dev thread for them | change code, merge, deploy, turn on a release flag in live, or contact users |
| **monitoring** | a standing chat per live feature or app: `role monitoring --app "<app>" [--feature "<feature>"]` | wakes on a schedule (T3 `schedule_task`) or an alert; checks errors, usage and sync health against the app's thresholds; files each finding on the backlog (`backlog add … --kind error --source "Monitoring"`; a repeat raises its count); flags Rigo (`waiting`) only past a threshold                                                        | change code, deploy, or touch live services (read-only checks only)          |

- A Project thread works through the repo's own agents: it asks the dev thread for items and batches; it doesn't build them. When the feature is live and its checklist done, it says so in its status line and asks Rigo to archive it.
- **Thresholds are an open setting (Rigo's call, not decided):** who sets them for each app is still open, and there are **no default thresholds**. Until an app has them, a Monitoring thread files what it finds on the backlog and flags nothing to Rigo; it never invents a threshold of its own.

## Tickets: one expedited agent per ticket

Rigo opens a ticket on a repo page (Hot fix, Question, Issue, Request) when someone needs an answer or a fix ahead of the backlog. Each ticket gets its own chat, started by the line its card gives him to paste. If your first message is that line, you are the ticket agent:

1. `node <skill>/desk.mjs ticket take <id>`, then `ticket show <id>` to read what the person said.
2. Work it by type:
   - **Hot fix**: broken in production. The ticket chat is its own dev thread (Release life cycle): its own dev branch cut from the default branch, in its own worktree (`git worktree add`), never the main checkout, where Rigo may be live with the front-end developer. Track the fix as a Work Item on this chat (`items add fix …`). Reproduce, fix, run the tests and db-change-reviewer, refresh this chat's preview and post the test card. Once it passes, propose its batch (`items release propose --items <n> "<fix>"`) and `ticket waiting <id> you "Approve the fix's batch"`. Never deploy before he approves; then the Release life cycle runs it (one batch per repo at a time: rebuild on the live commit if another went out first).
   - **Question**: answer from the code, the app and its data. Change nothing.
   - **Issue**: reproduce it. A small fix goes the hot-fix way; anything bigger goes on the backlog (`backlog add … --kind error --source "Ticket <id>"`) and the resolution summary says so.
   - **Request**: do it if it is small and safe; otherwise put it on the backlog and say when it is likely.
3. After each real step: `ticket step <id> "<what I did, in plain words>"`. Put the branch and PR on it: `ticket branch <id> <branch>`, `ticket link <id> <url>`.
4. **You never contact the person, and you don't draft replies or emails.** Write three short summaries instead, each a few plain sentences, no code words: `ticket summary <id> --issue "<what happened, in their terms>" --resolution "<what was done, or why not, and what they do now>" --procore "<a note ready to paste into Procore>"`. Write the issue as soon as you understand it and the other two when it is resolved; run it again to replace any one of them. Rigo copies them from the ticket. If he pastes in more from the person (`ticket heard`), it shows in `ticket show`.
5. When you need Rigo: `ticket waiting <id> you "<his next action, in one line>"`, e.g. `"Approve the fix's release batch"` or `"Test the fix on the preview"`. Waiting on the person: `ticket waiting <id> them "<what>"`.
6. When it is done and Rigo agrees: `ticket close <id> "<how it ended>"`. Closing files it, with its summaries, on the repo's backlog as done; the same problem again raises that item's count.

Every deploy starts with Rigo approving the ticket's batch (then the Release life cycle runs it to live), and only Rigo talks to the person. Tickets are opened only by Rigo.

## Reconcile: fold a repo's older chats into its page

Rigo usually reconciles a repo's older chats himself, on the repo page's **Older chats** walk-through (no agent needed). If he asks a chat to do it instead, or opens a **Reconcile chats** ticket, the agent does the same thing: turns every older chat of that repo into lines on the page, so the repo ends with one place to look. Take it like any ticket (`ticket take <id>`), then:

1. `node <skill>/desk.mjs chats` lists the older chats: title, machine, whether it waits on Rigo, its old role, branch or worktree, Board row (verb, ask, last move), issues, PRs and its next step.
2. For each chat, decide where its work goes and do it:
   - **Unfinished work** → `backlog add "<plain title>" --kind <error|update|idea|feedback> --link <issue or PR> --source "Chat <title>"`, in Now if it was in progress, otherwise Next. Same title as an existing item just raises its count.
   - **Waiting on Rigo** (test, decide, merge) → keep it as one line he can act on: a backlog item in Now with the ask in its title ("Test: …", "Approve batch …"); an unmerged PR is the agent's to finish, not his. Don't drop an unmerged PR or an unpushed worktree: name the branch.
   - **A person is waiting on it** → tell Rigo; he opens a ticket for it.
   - **Done or overtaken** → nothing to carry.
   - A planner's next step goes to the page: `page set next "<step>"`.
3. Then `chats done <thread id> "<where it went: backlog ids, PR, or done>"` and `ticket step <id> "<chat title> → <where>"`.
4. Never stop, archive or message another chat yourself. When all are done: `ticket waiting <id> you "Archive these chats in T3: <titles>"`, then once Rigo confirms, `ticket close <id> "<n> chats folded into the page"`.
