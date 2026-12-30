# dev-desk reference

The detail behind `SKILL.md`: every command, and the rules agents look up less often. `SKILL.md` holds the core rules and the one description of the release life cycle; this file never contradicts it. `desk` is `node ~/.claude/skills/dev-desk/desk.mjs`. The old Desk flow (planners, story leads, work chats, today/work roles, test sheets) is retired (#68, #96): a chat that still acts as one moves its open work onto its Work Items or the repo's backlog.

## Contents

1. Commands
2. Repo pages, records and the roster line
3. Work Items: cards, asks and notes in detail
4. Helpers and wakes
5. Modes in detail
6. Release details
7. Auditor
8. Pictures
9. The front-end developer's workspace
10. Support, Project and Monitoring chats
11. Tickets
12. Reconcile older chats

## 1. Commands

```sh
# Repo page
desk page                                         # about, objectives (Goals), next step, backlog, agents
desk page set next "<the next long-lead step>"
desk page set now "<objective>" "<objective>"     # also next-objectives, later, vision, goals, repo <owner/name>
desk records                                      # each agent's record: repo, branches, home machine, chat, test port
desk records set frontend --chat this --port 5740 # also --repo, --also, --dev, --prod, --machine, --tailscale
desk backlog add "<title>" --kind error|update|feedback|idea --source "<where>" [--link <url>]
desk backlog list [now|next|later|parked]
desk backlog take <id>                            # yours, into Now
desk backlog move <id> done|parked|…
desk on "<what you're on, plain words>"
desk ask "<a prompt Rigo can send you>"
desk waiting off                                  # clears an old "waiting on you" line; setting one is retired (#95)
desk role <frontend|developer|maintenance|support|project|monitoring> --app "<app>" [--feature "<feature>"]
desk role helper --parent <thread id>
desk role auditor                                 # asks Rigo; the chat is the auditor once he allows it (#93)

# Work Items
desk items show                                   # grouped by status, with recent comments; prints the mode
desk items add bug|fix|feature "<title>" [--details "…"] [--status sorted|added]
desk items status <#n> agent|test                 # added → sorted → agent → test → done (his card pass makes it Done; the hub closes a passed item still at Test once live; Rigo closes by hand)
desk items status <#n> waiting|parked "<reason>"   # refused while a question to Rigo is open on it (#115): unask/unblock it first, or leave the item where he sees it
desk items progress <#n> planned|helper|building|merged "<one line>" [--stands "<line> | <line>"] [--next "<what Rigo does next>"] [--asked "<line> | <line>"]   # merged: "<sha>: <what>"; helper part: "<chat id>: <part>"
desk items note <#n> "Fixed in <sha>: <what to look at, link>"
desk items test <#n> "<what to check>" --build <sha> --preview <url> --pass "<what passing looks like>" --why "<what this is>" --background "<so far> | <more>" --changes "<what his Pass starts>" [--where phone|computer] [--replace <card id>]
desk items withdraw <#n> <card id> "<why>"
desk items review <#n> mockup|sheet "<what to mark>" --link <hub page url> --why "<what this is>" --background "<so far> | <more>" --changes "<what his marks start>" [--where phone|computer]   # #109: Rigo's review queue, not Needs you; marks sent on the page close it
desk items review-done <#n> <card id> "<why>"   # #109: take a mockup or sheet out of the queue (replaced, or marked another way)
desk items ask <#n> "<question>" "<label>: <what it does>" "<label>: <what it does>" [--type question|blocking|pre-release|post-release|info] [--why "…"] [--rec "<label>"] [--changes "…"]
# --steps "<what to do> <url> | <what to do>" on ask, ask-general and block: a checklist of up to 10 steps, each with its own link (#248: the hub refuses a step without one, unless the step says it is done "on the hub")
desk items ask-general "<question>" "<label>: <what it does>" "<label>: <what it does>" [--type question|blocking|pre-release] [--why "…"] [--rec "<label>"] [--changes "…"]   # #90: about no single item (Agent asks)
desk items reask <#n> <entry key> "<question>" "<label>: <what it does>" "<label>: <what it does>" [--rec "<label>"] [--changes "…"]   # rewrite a question Rigo sent back with Fix this option (the key is in the hub's message)
# entry rules: a question or approval needs 2+ choices that say what they do, --rec naming one, and --changes; --type info puts a status on the item's History
desk items block <#n> approval|question|stuck|issue "<what you need>" [--options "A|B"] [--where phone|computer]
desk items unblock <#n> | items unask <#n> <question id>
desk items answer <#n> <question id> "<answer>" | items escalate <#n> <question id>|block   # dev thread, on a helper's question
desk items decided <#n|asks> "<decision>" --source "<where Rigo said it>" [--answers <question id>|block|none]   # also closes the one question open there; several open: it prints them, name one; never an approval
desk items foryou <#n> --answer "<short>" --next "<what Rigo does next>"   # dev thread, or the item's helper (#98)
desk items kind <#n> ui|plumbing
desk items verify <#n> "<what was checked>" --result "<command and its output>" --build <sha>   # plumbing, dev thread
desk items flag <#n> none "<why>" | flagged | reverted <revert sha> | live <build> | merged-again | name <flag>
desk items plan <#n> [off]   # planning prompt (deliverables with runnable checks, saved in the item's details); off drops the plan
desk items charter "<feature>" | charter <#n> status|off | charter <#n> add "<what>" --to M<n> --effect "<schedule effect>"   # pilot: feature charter prompt (ten parts + plan); status = manager + technical views with times; add = proposed scope line in the plan
desk workdoc [--publish] [--chat <thread>] [--out <file.html>]   # M7 (#236): a Front-end or Maintenance agent's working doc from hub data; --publish: the chat's doc (made once, its one tab updated after)
desk items skeptic <#n>   # pilot: skeptic brief for a charter or a merged milestone (advises, never blocks)
desk items evaluate <#n> --build <merged sha> [--worktree <path>]   # pilot: evaluator brief for a planned item, read-only, no gate
desk items brief <#n> --worktree <path> --branch <branch> [--dev <dev branch>] [--fix]
desk items brief release <batch #> [--worktree <path>]
desk items release show|propose|cut|fix|hand|cleanup|withdraw …   # fix <batch #> --at <sha>: a fix pushed on the release branch becomes the batch's release commit (#117)
desk items deploy start [--batch <#>] | step "<what>" | wait "<why>" --item <#n> | done "<what went out>" --pr <url> | failed "<why>" | rollback "<what>"
desk asks [none]                                  # what this chat still has in Rigo's court
desk image <id> <file>                            # save a pasted screenshot

# Tickets and older chats
desk ticket list|show|new|take|step|summary|heard|waiting|close|branch|link …
desk chats [done <thread> "<where>"]

# Auditor
desk audit context [--since <iso>] [--repo <t3code checkout>]
desk audit finding <contract-break|false-claim|unkept-promise|drift|note> "<one line>" --evidence "<…>" --origin <…> [--chat <id>] [--rule "<…>"]
desk audit confirm|dispute <#n> "<…>" --build <the check's sha> [--chat <dev thread id>]
desk audit who                                    # #98: the standing auditor chat; send after-release passes there
desk audit list | audit summary [--since <iso>]
```

## 2. Repo pages, records and the roster line

- The page (`<hub>/fleet/project?app=<app>`, all repos at `/fleet/repos`): About (vision, goals), Objectives (Now / Next / Later, shown as "Goals by horizon"), and one backlog (errors, updates, feedback, ideas) shown as the **Work** list with the next long-lead step on top (Later, Parked and Done start folded). Project info lives there, not in the repo or GitHub issues; `docs/PROJECT.md` keeps only architecture and build knowledge.
- The three repo agents (their ways of working, #211: `SKILL.md`): **frontend** (Rigo leads it live) designs and iterates in his chat on the preview against production data, keeps the Now lane current and, when he switches away, parks the work and sets the next step; never routes him elsewhere or asks him to file things. **developer** (background) takes items put in Now for it and carries a feature end to end in its repo's sandbox on a charter and item plan, then hands it over ready to test; never starts an item nobody put in Now. **maintenance** (background) triages errors, dependency and platform updates, files them on the backlog and fixes small ones in PRs that CI proves; no product changes without Rigo's OK.
- **The guard's role rules (#211):** with the hub's flag on, the guard reads the chat's agent from the hub (a helper's is its dev thread's). Making or removing an environment (`doctl apps create|delete`, `doctl databases create|delete|fork`, `databases db|pool|replica create|delete`) runs only for the developer agent; a new app still needs a release batch, except (#213, with its flag on) the developer agent's sandbox: `doctl apps create|update|create-deployment` with the word `sandbox` in the command (its spec file or app name) needs no batch. A database command that loses data (drop, truncate, a delete or update with no WHERE, a column dropped or renamed, a Mongo drop or empty-filter delete, `pg_restore --clean`, `prisma migrate reset`, `--force-reset`, `--accept-data-loss`) runs only for the developer agent and only when the command names its sandbox (the word `sandbox` in the database name, URL or variable). Scripts run from a file (`psql -f`, a migration runner) aren't read: the contract still applies. With the hub unreachable, both are blocked.
- **Each agent has a record** (app + role): its repo, dev → production branch, home machine, chat and test port. Work Items, Needs you questions, wakes and queued backlog items go to the record's chat. When an agent moves to a new chat, point the record at it (`records set <role> --chat this` from the new chat, with Rigo's OK): open items, questions and cards move with it.
- **Moving a repo's Work Items to its new chat (any machine):** where the hub has the move switched on, `records set --chat` refuses once the old chat has items; use this instead, with Rigo's OK. Open the new chat in T3 on its machine, in the same repo, and leave it empty. From the chat that has the items: `items move <new chat's thread id>` shows the counts and changes nothing; add `--yes` to move. Items, releases, history, questions, cards, undelivered messages and helpers move in one step, numbers unchanged, and the record gets the new machine and chat. It is refused while a release is asked for, queued or running. Afterwards the old chat's links and `--chat <old id>` reach the new chat with a one-line notice, and the old chat can read but not change the items. `items move --undo`, from the new chat, puts everything back until something new is written there; after that, move back with `items move <old chat's id> --yes`. T3 itself still sends a running background helper's final answer to the chat that started it, so let helpers finish first when you can.
- **Each agent has a title** (#158): 3–6 plain words of what it is working on, on its agent card under the F / D / M badge. `agent title "<words>"` sets it (`""` clears; 60 characters at most), and the hub keeps who set it and when; Rigo or any worker can also edit it on the card. Set it when you start a piece of work and whenever its scope changes.
- Keep `on` and `ask` true at the end of every turn: they are the one line Rigo sees for you in T3.
- `backlog add` captures anything worth doing later in one line; a repeated error raises its count instead of duplicating.
- Helpers are for Work Items in Realtime and Later mode; otherwise work directly in the chat.

## 3. Work Items: cards, asks and notes in detail

**Cards**

- **Card layout (Rigo 2026-12-10: no run-on sentences).** One short title line, then the steps one per line, numbered, each "do this → you see that", at most 6. Split a bigger check into more cards; group phone and computer into separate cards (`--where`). `--pass` is one or two short bullets. Write real line breaks in the argument:
  ```
  items test 104 "Materials › Developer: its top line leads back
  1. Look at the top line → it reads Home › repo › chat
  2. Click the repo step → the repo page
  3. Press Back → the same chat, same item open" --pass "- Every step opens its page" --build <sha> --preview "<preview>/<the chat's address>" --see "Materials › Developer" --where computer
  ```
  The card shows numbered lines and `-` bullets as lists.
- **One card, one screen (#187).** The card has one button, Open the screen, which opens `--preview`: the changed screen itself with the example open (the sheet you rotated, the job with the new column), never the Work Item's own page, a home page or a list to look through. No links in the steps; a check that spans screens is a card each. The title or step 1 names the example, in the words of one of the `--see` texts. A home or list page that is itself the thing tested: `--screen "<why>"`; on the fleet that also checks the left panel (Home's Me list), scrolled to however far down (#215).
- **Checked before it is posted (#187).** `--see "<text>"` (repeatable) is what Rigo should see there: the tool opens the link (at phone size with `--where phone`), requires every text to be visible, and puts the picture on the card with each text outlined (one more picture for each text further down the page); the card reads "Checked on the preview <time>" ("on the live app" after a deploy). It also refuses a link that moves on to another address, words found only in a menu or side list, words something covers (an expired session, an open dialog), and a not-found, no-access or sign-in page. **Use text only the open record shows**: its own title, number or a value in it. The tool can't tell every list from the record, so a name that also stands in a list beside it proves nothing. Text under 4 characters, or that the site's home page also shows, is refused: it would pass on a wrong page. If it isn't there, nothing is posted and the error says what the page showed. **When the link changes:** if another address is the screen, link that one. If the app uses up or rewrites the link's values (`?open=7` goes away), keep the link and add `--lands "<where it ends>"`: same host, never a home or list page; it is kept on the card and `items recheck` shows it. A hub that can't keep checks yet stops the tool before it opens anything: say so, don't work around it. `--unchecked "<why>"` posts without opening (another app's login, Excel, or the menu or side list itself is what changed), and the card says so. `--signin` adds the sign-in as the first step.
- **Enough to answer on the spot (#163).** Say why it's needed and what a Pass or the answer unblocks (`--why`), up to three short lines of background with dates: what was decided and built, by whom (`--background "15 Dec: … | You decided: … | PR #121 built it"`, on `items test`, `items ask`, `items ask-general` and `ticket waiting`), and the minutes a test takes (`--minutes 3`). Name PRs by full URL. Without them the ticket screen falls back to the last decision and step.
- The browser runs from this machine's t3code checkout (`fleet/dev-look.mjs`), one run at a time; a second one waits.
- **`items recheck`** opens every open card of the chat again (after each preview refresh, and in the auditor's pass). A failure is yours: bring the screen back, `--replace` or withdraw the card; never tell Rigo to work around it. The preview runs on a copy of hub data: a card for something created after that copy needs `fleet/dev-review.sh stop`, then `start --fresh-data`, which replaces the preview's test data and its sign-in.
- Every card names its build and preview (#82). The hub refuses a card without either, and a production link (live hub, an app's live site, any public host) unless the item went out in a deployed batch. A repo's named public test sites (`DEFAULT_TEST_SITES` in the hub's `liveCheck.mjs`, plus the hub's `data/test-sites.json`; Precon's precon-next.cfevans.com) count as previews (#207).
- Say where a check can be done: `--where computer` (running app, Review window, Excel, dev build) or `--where phone` (a screenshot or the live site settles it). His phone marks each 📱 or 💻 and greys out the 💻 ones.
- Fix a card, don't repost it: `items test … --replace <card id>` updates it in place and checks it again (what you leave out stays as it was; the old picture is kept in its history); `items withdraw` strikes one that no longer applies. Both only until Rigo passes or fails it.
- If an unasked change touches a screen he didn't ask for, ask once on Agent asks whether he wants a card, and default to your own check. When you add items he didn't ask for, say so in one line.

**Asks and Needs you**

- Release batches waiting for his Approve are already on his list: a reply line about one ("approve batch #6") isn't an unfiled question (#98).
- Normal back-and-forth (notes, plans, progress, cards, everyday `items ask`) stays on the item. Urgent, blocking or wrong goes on his **Needs you** list (sidebar, Review window, phone) with `items block`: `approval|question|stuck` when work can't go on, `issue` for a problem he should know about. His phone tags each "Phone" or "Needs a computer"; add `--where` when that guess is wrong.
- Agent asks (#90): the chat's pinned entry next to Deploys. Use `asks` in place of `<#n>` to take one back or answer a helper's (`items unask asks <id>`, `items answer asks <id> "…"`, `items escalate asks <id>`). "Skip / decide later" is not a decision: the question stays open.
- #95 retired `decide`, `decisions` and the `waiting` line; desk.mjs prints where to ask instead. Old decide cards and waiting lines were moved to Agent asks: answer and clear them there. Everything asked, plus approvals, problems and cards, makes his one **Needs you** number on the sidebar, home and phone.
- You own these notifications (#54): if a reply only suggests something, `asks none`. If your turn ends with unfiled questions, the end-of-turn check sends you back once, then files them as "From chat" (or on Agent asks when they name no item); they're yours to clear.
- The Next line (#200): the same check reads the reply's last paragraph for `Next:` and one of the three prompts (review or test #n; #n and what you're doing; work items done, how to proceed). That line is the prompt itself, so its question isn't filed as an unfiled ask. The hub sees a chat's running helpers and its own releases, not a machine's scheduled tasks, so form (b) backed only by one names it ("the scheduled task reruns it at 7:30") and is taken at its word.
- Clear stale asks (#6): the end-of-turn hook lists what is still in his court with each clear command (`items unblock`, `items unask`, `waiting off`, `ticket waiting <id> working`). Clear what is settled, rewrite what changed. When Rigo wrote in a chat since an ask, Needs you tags it "may be settled" and the hub wakes the chat once to confirm or clear it.
- **What he does in a chat counts (#191).** A question pop-up he answers closes the filed entry with the same words; a deleted chat's questions go. When he types only "approved", the one approval open in that chat is pressed; only "deploy", the one release on offer there. Nothing else in a message counts: not a longer sentence, a message queued behind a working agent (even once it is sent), two open at once, one snoozed or on hold, one filed or changed after he typed, a release waiting beside an approval, or a test result. If the hub says it pressed nothing, or the entry is still open, point him to the button; never act on the word yourself.

**Notes and the card's top box**

- **For you box (#9):** whenever you stop on an item, `items foryou <#n> --answer "<short answer to his latest note>" --next "<what he does next>"`, plain words, no links. Add `--asked "<what was asked>"` once and `--stands "<where it stands now>"` each time: with `--next` they are the three lines at the top of the item, and "a | b" shows as bullets. Keep them current at every check-in: `items progress` takes the same three options. No chat ids, commits or flags in them. When he writes after it, `items show` says STALE: set it again.
- Messages from his phone (#8) arrive as "Rigo, from his phone: do this next…" or "…stop at the next safe point…"; treat any new item with them like one he added.
- "Back to agent" means he is done with the item for now: act on his results; untested checks are parked.
- Your comments are notes, cards and questions; his are notes, screenshots and voice. Leave stashed items alone; never rewrite his titles or details unless he asks.
- Rigo moves items himself too (any status, with a short note that reaches you): follow it.

**Flags in detail**

- The preview is a dev build, so every flag is on there. Entry: `"<id>": { "stage": "dev", "what": "…", "item": "<chat> #<n> <title>" }`. A repo without `release-flags.json` uses its own flag, off on live by default. Rigo can take a flag to Me on the card (live for him only); copy his stage into the file.
- `items flag <#n> flagged` puts the item behind its flag: it takes back a `none` and switches the flag on (#112; a done legacy item stops blocking batches). An item whose flag Rigo switched off counts as unflaggable. After its merge is reverted, `items flag <#n> reverted <revert sha>` (the hub checks it against git). Work behind a flag other than the item's own (a follow-up after its first flag shipped and was removed; its brief names the new one) is recorded with `items flag <#n> name <flag>` before the merge: the cut turns on only the flag the item names, and refuses while one names a flag `release-flags.json` lacks (#245).

## 4. Helpers and wakes

- A helper's prompt is exactly `items brief` output, with nothing removed: the item, Rigo's feedback, the flag rule and its check-ins. Start it with `delegate_task` in the background (worktree isolation) so it is the dev thread's child; never `t3_thread_launch` or a top-level chat, which never report back.
- Helpers pull, merge into the dev branch and push; on a rejected push, pull and retry; never force. They don't deploy, release, post cards or message the dev thread; their merge note (or `progress merged "<sha>: …"`) or block wakes it (#72). A helper may add notes, questions, blocks and progress, name its item unflaggable, and set its item's For you line (#98); it may not verify, answer, post cards or deploy (#93).
- The hub records each item's helper chat from its check-ins (`items show`: `helper chat <id>`), and every helper of a shared item with its part (#98).
- **Merge notes (#98):** `items progress <#n> merged "<sha>: <what changed, how to check it>"` from the dev thread or a helper makes the hub write "Merged into the dev branch at <sha>: …" on the item (once per commit); a merge note written by hand also marks the item merged. Either way the cut guard and the batch checks see the merge, and on a shared item another helper's later check-in never clears it; a dispute names the helper whose merge it is about.
- Wakes the dev thread gets: `[Hub] Helper finished #n`, `[Hub] Helper blocked on #n`, `[Hub] Helper question on #n`, `[Hub] Rigo failed a check on #n` (card, his note, screenshots, the helper chat), `[Hub] The auditor disputed …`, `[Hub] Deployed: …`, and "Hub check: a helper stopped checking in" after 20 quiet minutes (look at its chat, then restart it, re-hand the item, raise what it waits on, or note its merge). Rigo is flagged only if the item is still quiet 20 minutes after that. Each wake shows on the item's Activity.
- **Nudging another chat (#221, once its flag is on):** an agent that finds another chat's item stuck (at Test or Waiting with nothing for Rigo) wakes that chat with `items note <#n> "<one concrete next step>" --chat <its chat> --nudge`: one wake on the owning chat, at most every 12 hours per item; the nudging chat does not become the item's helper. Without `--nudge` a note from another chat makes it the item's helper, so never leave plain notes on another chat's items.
- A failed card or a disputed check (#85, #98): send `items brief <#n> --fix` to the same helper chat (in T3: `t3_thread_send`; with the auditor, the cases where work goes back to the same child), then `items progress <#n> helper "back with <chat> for the fix"`. If that chat is gone, start a fresh helper with the same brief.
- A plumbing item's check (#91): after the merge, `items verify … --build <the dev branch sha it ran on>` passes the item, and it joins the open release. It stays open only while a question, something raised or a test card on it does, and passes by itself once that is settled. Rigo can reopen it by commenting (#83). The auditor looks at every check afterwards, on its hourly run: confirm is only recorded; dispute reopens the item with the reason and takes it out of a release that isn't cut yet (a press on that release ends; the rest go in the next one). Cut already, it still ships there unless you stop that release; live already, it is follow-up work. Either way: fix, check and verify again. A verdict names the build it re-checked; the hub refuses one whose build isn't the item's current check (#98). Verify again at a newer build any time before the auditor rules. The hub refuses `verify` on a ui item and from a helper.

## 5. Modes in detail

- **Working the list:** a "Rigo updated this chat's Work Items:" message names each change and the mode. `items show` marks `NEW FROM RIGO:` under changed items; reading clears his unread dots and marks them picked up. His Items page tracks each item (Sent → Picked up → Planned → Building → Ready to test → Done); a step without its check-in looks stalled.
- **Hands-on:** one item at a time; after an `items ask`, wait for his answer on that item. Keep chat replies short; the item is the record.
- **Realtime:** only plan; hand each item, or a group touching the same code, to a background helper. Reply in a line or two and end the turn. The hub wakes you for his changes, a helper's merge or block and a stalled helper, even with his tab closed.
- **Later:** you are told only when he hands items over (Send now, Send all, or the daily pickup). Others say `SAVED FOR LATER (not yet)`: never act on those. Work handed-over items the Realtime way, assume he isn't watching, park questions on the items, finish with one summary note on the top item.

## 6. Release details

The steps are in `SKILL.md` (Release life cycle). What each one involves:

- **Who:** the dev thread merges and releases on its own (decided 2026-12-10). Rigo's touchpoints are the cards on the preview and the one Approve or Deploy tap. A ticket chat is its own dev thread, with its own dev branch, preview and batch.
- **Preview:** the repo's app from the dev branch on its home machine, linked on cards by its shared address (`https://<machine>.ts.net:<port>`) where it has one, so the card opens from his phone and any computer. A `localhost` link is for `--where computer` only: the card opens it at that machine's address, which works once the port is shared; the hub refuses one for the phone. Share a port that isn't yet only when Rigo asks (the `t3-app-review` skill). Refresh the preview after each merge, then `items recheck`.
- **One rolling release:** exactly one is open per dev thread, worked out from the items, never stored. Its number is above every batch and deploy number before it and is never reused. Rigo can leave a flagged item out and put it back. His press sends the number and items on his screen; the hub refuses it, naming the new list, if either changed. A pressed release that hasn't started ends if one of its items is failed, reopened or reverted. Merged work with no flag that hasn't passed blocks it until it passes, is reverted, or he names it under Deploy anyway. A release proposed before this flow keeps its number and ships or moves into the next one. What passed before the flow was first on in that hub never joins by itself (unless a release still open then held it) and never blocks; Deploys lists it folded. If it should ship, Rigo adds it there or you run `items release add <#n>`; if it is already live, record it: `items flag <#n> live <build>`. The cut and the start refuse one with no flag only when git shows the release holds it and the last live release did not. `items release propose` from an older desk tool proposes nothing and says where each item stands. The Propose / approve and Override lines below are for a hub without it.
- **Propose / approve:** a batch carries at most 40 items; the hub refuses a longer list rather than cut it short (#98). The hub flags unpassed items. Pressing Deploy approves the proposed batch and nothing else; with none proposed it makes a batch of his passed items only. A proposal carrying an unpassed item waits for his Approve. A plumbing item counts as passed on its recorded agent check; one the auditor disputed does not. `items release show` lists batches; `items release withdraw <#>` takes one back.
- **Cut:** `--at <commit>` cuts at another commit than HEAD; `--push no` skips the push. Nothing is checked out. Run the release from `git worktree add <path> <branch>`; the release scripts (`fleet/deploy-hub.sh`, `build-server.sh`, `update-machines.sh`) need `--batch <id>` (or `T3_RELEASE_BATCH`) and refuse any other commit. A fix found during the release is committed on the release branch. The cut refuses (auditor contract break 0fecf16fd5b6) while the dev branch carries merged work with no flag that the batch doesn't name: propose a batch that includes it, or revert its merge. Only such work the cut commit holds counts (checked in git: one merged after `--at` doesn't); no merge recorded, or git can't tell, still refuses, naming the item.
- **Staged cut:** each batch item's flag goes to the stage Rigo approved on its card (dev, me or everyone; everyone when he picked none). `--stage 88=dev,90=me` sets it from his decision on the item. The cut prints what ships staged, the batch records it, the release brief names it, and `cleanup` keeps those flags (a later batch turns them on).
- **Release helper (#84):** once `items release hand` records it, the guard and the hub let that chat, and only it, run the release scripts with `--batch <id>`, push the release branch or to the deploy branch, and run `items deploy start|step|done|failed|rollback` for that batch. It changes no code: a release fix goes back to the dev thread. You can still deploy a small batch yourself.
- **Recording (#26):** `items deploy start` (refused without an approved, unused batch of this chat; binds the deploy to it. It checks in git which unflagged, unpassed merges the batch's release commit holds and the hub blocks only on those, or on any it can't tell about: run it from a checkout of the repo), `items deploy step "<what just happened>"` after each step, then `items deploy done "<what went out>" --pr <url>` (marks the batch used and only its items deployed) or `items deploy failed "<why>"`. **Done means the hub (or app) is live and verified.** A machine whose chat is busy installs after it: add `--later <machine>` per machine, never hold the deploy open for one; its line on the deploy reads "installs when its chat is idle", then "installed" once that machine reports the release (if the hub says it doesn't take `--later` yet, record done after the installs). `deploy done` checks the hub's server build against the bound batch's recorded release commit and fails closed: it refuses while the build lacks that release's `apps/server` or `packages` changes (fleet repo), and whenever it can't complete the check (hub answer, running deploy, batch, release commit, server build, git): run `fleet/build-server.sh --batch <id>` before the machines' Install, or record why not with `--server-skip "<why>"`. One batch per repo at a time: if another chat is deploying, wait, then rebuild your batch on the live commit. Deploy next: Rigo can queue a batch while a deploy runs (`items show` says so). Don't start it: the hub refuses a second start, and wakes the dev thread with its steps when the running one ends, live or failed. Deploy when free: finish your current step first. Deploy now: pause at the next safe point.
- **Once approved,** that is his go-ahead for that release even where a repo's CLAUDE.md says agents never merge: open the release PR, let it merge once every check passes (`gh pr merge --auto`), deploy, confirm the app came up (health check, a page load), `items deploy done`, and say in one line that it's live.
- **Critical changes stop for his one-tap go-ahead,** by the diff: (1) a database migration or anything that changes or deletes production data; (2) login, permissions or security; (3) secrets, hosting or cost settings (app spec, instance sizes, Doppler, DNS, paid services); (4) a failing or skipped check. The dev thread raises `items deploy wait "<which, in a few words>" --item <#n>` (a release helper stops and reports instead). Carry on only after he answers (`items deploy step "go-ahead given; …"`); a no ends it with `items deploy failed "held: <why>"`. Never retry a failed critical change without a new go-ahead.
- **If the app doesn't come up,** put the last good release back, check it's up, then `items deploy rollback "<what failed; what you put back>"`, which tells him on Needs you.
- **Deployed notice:** on `done` he gets a "Deployed" FYI on Needs you that clears once seen (#87; with #107's types on it's a status update, off Needs you); when a release helper finished, the dev thread gets `[Hub] Deployed: …` listing each item and commit: check it from the system, then merge back and clean up.
- **Deploy anyway (#89):** when a batch carries unpassed items, Rigo's Deploy offers Deploy anyway with an optional reason; an unflaggable unpassed item also needs his second confirm naming it. Rigo-only, logged on the batch (`bypass`) and each item's History. Treat that batch like any approved one; never suggest it.
- **Override:** when the batch step can't run (the hub was down), only Rigo overrides, on the Deploys view. Agents never override; while the hub is down, wait and tell him what's waiting.
- **The guard hook** (installed by `install-client.sh`) blocks, without an approved batch of this chat: the release scripts, `items deploy start`, `gh pr merge`, a push to `main`/`master` and `doctl apps create-deployment|update|create`. It always blocks `items status <n> done`, approving a batch, `git push --force` and work-destroying git (`git clean`, `git checkout -- .`, `git restore .`, `git branch -D`). `install-client.sh --check` and `--skills-only` always run; reinstalling or rolling back the client is allowed under an approved batch and for an hour after one deploys. Every propose, approval, decline, override and deploy is logged on the batch with who and when. With the hub's flag for #212 on, it also blocks printing secrets into a transcript: a dump of the whole environment (`env`, `printenv`, `set`, `export -p`, `declare -p`, `/proc/<pid>/environ`, `process.env` or `os.environ` printed whole) and printing a variable whose name ends in TOKEN, KEY or SECRET; names (`compgen -e`), lengths (`${#NAME}`) and `${NAME:+set}` stay allowed. With the hub unreachable it blocks.
- Each repo's preview address and release steps live in its `AGENTS.md` / `CLAUDE.md` (the Dev platform's: the fleet section of t3code's `AGENTS.md`).
- **After each release report,** the dev thread sends the standing auditor chat (`audit who`) "Run an auditor pass: follow ~/.claude/skills/dev-desk/AUDITOR.md." with `t3_thread_send`. Only when there is none yet does it start one as a Codex child (`delegate_task`, Codex, background) with that prompt; that chat asks Rigo once (`role auditor`) and stays the auditor. Its hourly run is a scheduled task bound to that same chat (#98).

## 7. Auditor (#80)

One fleet-wide auditor checks what agents said against what happened: merge shas and "it's live" claims against git and the live build, the release contract, promises made in replies, silent helpers and rule drift. It runs on Codex, following `AUDITOR.md`.

- **Rigo sets the auditor (#93), once (#98).** `role auditor` asks him; the chat becomes the auditor only when he allows it, and until then `audit confirm|dispute` and findings are refused. That chat stays the standing auditor: every after-release pass and hourly run is sent to it (`audit who` names it), never to a new chat, so Rigo is never asked again. A new auditor (that chat is gone or he wants another) is again his Allow.
- **Read-only.** It reads with `audit context` and writes only findings, its re-check of each answered finding and its verdict on plumbing checks; the hub refuses its other Work Items writes.
- **Findings** go on the hub's Accountability list (`<hub>/fleet/accountability`) with evidence and origin, stamped `auditor`. The hub sends each to the chat it is about, or to its repo's developer agent when that chat is gone or none is named; it shows under Agent asks on that chat's Work Items and never on Rigo's list. A contract break or false claim wakes the agent (after its current turn); the rest wait for its next `items show`. One left unanswered for a day is brought up again, at most once a day. With no agent to take it, it stays on the Accountability page, which says so. Rigo can still mark any Resolved or Wrong there. _A hub that doesn't send findings to chats yet (`desk finding` says so) puts contract breaks and false claims on his Needs you instead._
- **A finding about your chat:** read it with `desk finding`, fix what it names (post the missing card, file the ask, correct the claim in an `items note`), then `finding fixed <id> "<what you did>" --evidence "…"`. If it's wrong, `finding dispute <id> "<why>"`. On its next pass the auditor closes it (`audit close`) or sends it back with why (`audit send-back`). The audited chat never closes its own. Ask Rigo (`items ask`) only when the fix needs his decision; otherwise he isn't told.
- The Friday review reads `GET <hub>/fleet/accountability/summary?since=<iso>`: the counts since then, and `stillOpen`, every finding not closed yet with who has it and what they answered.

## 8. Pictures

When Rigo pastes a screenshot on a Work Item, `items show` lists its id. Save it with `desk image <id> /tmp/shot.png`, then read the file.

## 9. The front-end developer's workspace

Rigo leads the front-end developer in the **Review window** (two-panel icon in the chat header): what to review and the app's status on top, the chat in the middle, the running app on the right. At the start of every session:

1. Start the app the `t3-app-review` way and post its `http://localhost:<port>/<path>` link in this chat (the side browser runs on this machine). Re-post the deepest link when you change screens. A Tailscale link only when he asks for his phone or to share it; once there is one, use it on the test cards, which open elsewhere too.
2. Keep the repo page true: the item you're on in Now (`backlog take <id>`), `page set next "<step>"` when the next step changes.
3. When he asks you to park the work, move it to Parked, write the next step and say where it's saved. When he asks you to pick up, read `page show` and say in two lines what you'll do first.
4. If he asks you to start or stop the app, do it and say whether it is up.

Then say one line: "Open the Review window: pages and app status on top, the app on the right."

## 10. Support, Project and Monitoring chats

- **Support (#32):** a short-term fixer for a ticket or one-off fix (`role support --app "<app>"`; a ticket chat becomes one when it takes the ticket). It does its one job, puts leftovers on the backlog and asks Rigo to archive it. The audit flags one still open after a week.
- **Project and Monitoring (#71):** typed chats started from the repo page's Project and monitoring section; no record, dev branch, preview or batch of their own.
  - **project** (`role project --app "<app>" --feature "<feature>"`): one chat per feature go-live. Owns the go-live checklist, dates, which items and batches it needs, and readiness beyond code (training, announcements, data, support). Keeps one status line true (`on "<where the go-live stands>"`); asks the dev thread for items and batches. Never changes code, merges, deploys, turns on a flag in live or contacts users. When the feature is live, says so and asks Rigo to archive it.
  - **monitoring** (`role monitoring --app "<app>" [--feature "<feature>"]`): wakes on a schedule or alert, checks errors, usage and sync health, files findings on the backlog (`--kind error --source "Monitoring"`), and flags Rigo (`items ask-general`) only past a threshold. Read-only. Thresholds are Rigo's open call: there are no defaults, so until an app has them it flags nothing and never invents one.

## 11. Tickets

Rigo opens a ticket on a repo page (Hot fix, Question, Issue, Request) when someone needs an answer or fix ahead of the backlog. If your first message is the line its card gives, you are the ticket agent:

1. `ticket take <id>`, then `ticket show <id>`.
2. By type:
   - **Hot fix:** the ticket chat is its own dev thread: its own dev branch from the default branch, in its own worktree (never the main checkout). Track it as a Work Item (`items add fix …`); reproduce, fix, run the tests and db-change-reviewer, refresh this chat's preview and post the card. Once it passes, propose its batch and `ticket waiting <id> you "Approve the fix's batch"`; the release life cycle runs it after he approves.
   - **Question:** answer from the code, app and data. Change nothing.
   - **Issue:** reproduce it; a small fix goes the hot-fix way, anything bigger on the backlog (`--source "Ticket <id>"`).
   - **Request:** do it if small and safe; otherwise backlog it and say when it's likely.
3. **Keep the ticket's three lines current** (the top of the ticket screen, one plain sentence each): `ticket lines <id> --asked "…" --stands "…" --next "…"` when you take it, then with each real step: `ticket step <id> "<what I did>" --stands "…" --next "…"`. Also `ticket branch <id> <branch>`, `ticket link <id> <url>`.
4. **Never contact the person or draft replies.** Write three short plain summaries: `ticket summary <id> --issue "…" --resolution "…" --procore "…"` (the issue as soon as you understand it, the rest when resolved). `ticket heard` adds what Rigo pastes in from the person.
5. `ticket waiting <id> you "<his next action>"` or `ticket waiting <id> them "<what>"`.
6. When done and Rigo agrees: `ticket close <id> "<how it ended>"`; it files on the backlog as done.

Only Rigo opens tickets and talks to the person.

## 12. Reconcile older chats

Rigo usually reconciles a repo's older chats on the repo page's Older chats walk-through. If he asks a chat, or opens a Reconcile chats ticket, take it like a ticket, then:

1. `chats` lists them: title, machine, whether it waits on Rigo, old role, branch, Board row, issues, PRs and next step.
2. For each: unfinished work → `backlog add … --link <issue or PR> --source "Chat <title>"` (Now if in progress, else Next); waiting on Rigo → one Now item with the ask in its title (an unmerged PR is the agent's to finish; name every unmerged branch or unpushed worktree); a person waiting → tell Rigo, he opens a ticket; done or overtaken → nothing. An old planner's next step goes to `page set next`.
3. `chats done <thread id> "<where it went>"` and `ticket step <id> "<chat title> → <where>"`.
4. Never stop, archive or message another chat. When all are done: `ticket waiting <id> you "Archive these chats in T3: <titles>"`, then `ticket close` once he confirms.
