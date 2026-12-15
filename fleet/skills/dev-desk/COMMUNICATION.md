# Who tells whom what (#177)

One page: every event in the Work Item flow, who hears it, where, by what, and the rule that keeps
it to once. **Where**: Item = the Work Item's page and History; Needs you = Rigo's list (hub and
phone app); Phone = a web push (`push.mjs`: one alert per 3 min for any new Needs you entry, never
from the preview hub); Wake = a message queued for the dev thread (`phoneWakes` / `state.wake`,
collected by its machine; merge wakes wait while it is busy).

## Helpers (background children of the dev thread)

| Event | Who is told, where | Mechanism | Once because |
|---|---|---|---|
| Helper started / progress | Item (progress line) | `items progress` | No wake, no phone: progress is for reading |
| Helper quiet 20 min | Dev thread: Wake | hub `planStallWake` | `stallWokeAt` per item |
| Still quiet 20 min after that | Rigo: Needs you + Phone ("Stalled") | `needs.mjs` | One entry per item while stalled |
| Helper merged | Dev thread: Wake ("Helper finished #n") | `items note "Merged into the dev branch at <sha>"` → `planHelperWake` | One per sha; dropped if the dev thread already acted on the item. The helper's own final report also returns to the dev thread (delegate result): the wake is the backstop |
| Helper stuck / blocked | Dev thread: Wake | `items block <n> stuck` → `planHelperWake` | Wake id = write id |
| Helper question (routed) | Dev thread: Wake; **not** Rigo | `items block <n> question` / `items ask` → routed | Dev thread answers, or `escalate` puts it on Needs you |
| Helper question escalated / straight to Rigo | Rigo: Needs you + Phone; dev thread: Wake (FYI, "only Rigo answers") | `escalate`, or rules on | Needs you id per question |
| Helper's chat ends a turn | Nobody | end-of-turn check skips helper chats (`isHelperChat`) | A helper's reply goes to its dev thread, which files what reaches Rigo |

## Checks, cards and the auditor

| Event | Who is told, where | Mechanism | Once because |
|---|---|---|---|
| Test card posted (UI item) | Rigo: Ready to test list and the Needs you count; **no push** (open question for Rigo, below) | `items test` | One card per check; `--replace` swaps it |
| Rigo passes a card | Dev thread: Wake (changes) | `touch` → `planWake` "changes" | Each change told once (`toldThrough`) |
| Rigo fails a card on a helper's item | Dev thread: Wake ("failed-card", whole note, helper chat, `brief --fix`) | `planFailedCardWake` | The changes wake carries only a pointer to it |
| Agent check recorded (plumbing item) | Auditor (its own run reads `audit context`) | `items verify` | `awaitingAudit` until it rules |
| Auditor confirms | Item (note, passed); dev thread: Wake | `audit confirm` | **New (#177)**: before, nothing told the dev thread the item could ship |
| Auditor disputes | Item (note); dev thread: Wake with the reason and `brief --fix` | `audit dispute` | Wake id = audit write |

## Questions, asks and answers

| Event | Who is told, where | Mechanism | Once because |
|---|---|---|---|
| Agent asks Rigo (item) | Rigo: Needs you + Phone | `items ask` / `items block … question\|approval` | Needs you id per question |
| Question not about one item | Rigo: Needs you ("Agent asks") + Phone | `items ask-general` | Same |
| Reply asks Rigo but filed nothing | Agent: one Stop-hook block asking it to file; then backup "From chat" entry on Needs you | `desk.mjs asks --hook` (Stop hook) | `stop_hook_active`: once per turn. Quiet for lines that only point at items already waiting (an untested card, a raised block, an open question, a proposed batch) and **(#177)** for "try the test cards" with no number when this chat has cards waiting, and for "Work Item 54" written out. A backup older than 30 min is dropped, not posted |
| Asks still open from before this turn | Agent: same Stop-hook block | `asksToRemind` | Once per ask per Rigo message (`remindedAt`, shared with the settle wake) |
| Chat idle 2 min with asks Rigo has moved past | Dev thread: Wake ("Hub check") | `planSettleWake` | Same `remindedAt` record: never repeats the Stop hook's reminder |
| Rigo answers a question / block | Dev thread: Wake (changes, or "Rigo answered …" for a from-chat ask) | `touch` / `tellAgent` | `toldThrough` / one per answer |
| Rigo sends a question back or replies | Dev thread: Wake (next) | `tellAgent` in `entry-feedback` | One per reply |

## Releases

| Event | Who is told, where | Mechanism | Once because |
|---|---|---|---|
| Batch proposed | Rigo: Needs you ("Approve") + Phone | `items release propose` | One entry per batch |
| Rigo approves / declines | Dev thread: Wake with the next step (cut and hand, or fix and re-propose) | **New (#177)** `batchDecisionMessage` via `tellAgent`. Before, the approval bumped the change count but the changes wake had no item to name, so it said nothing | Wake id per decision |
| Rigo presses Deploy | Dev thread: Wake (deploy, "steer" when urgent) | `deploy-request` → `planWake` "deploy" | `toldAt` per deploy |
| Release live | Rigo: Needs you FYI (clears on view) + Phone; dev thread: Wake (items → commits) | release helper `items deploy done` → `notice`, `deployedWake` | `deploy-ack`; wake id per deploy |
| Deploy failed / rolled back | Rigo: Needs you + Phone; dev thread: the release helper's own report (delegate result) | `items deploy failed\|rollback` | Until Rigo acks it |

## Every turn (Claude Code hooks)

| Hook | From | What it does | Kept to |
|---|---|---|---|
| UserPromptSubmit `reply-reminder.sh` | claude-setup `my-setup` | The reply format, one short paragraph | **(#177)** Not in helper chats (delegated tasks): their report goes to the dev thread, and the brief sets its shape |
| SessionStart `thread-name.sh` | claude-setup `my-setup` | Name the T3 thread | **(#177)** On a new or cleared session only, not again after each resume or compaction |
| Stop `desk.mjs asks --hook` | t3code `install-client.sh` | Unfiled questions and stale asks (above) | Once per turn; silent with nothing open |
| PreToolUse `guardHook.mjs` | t3code `install-client.sh` | Blocks deploys, merges to main and Rigo-only ops without an approved batch | Only on the commands it names |

Not ours: the harness's mid-turn "the user hasn't heard from you" nudge comes from Claude Code
itself, not from any hook here; nothing in this setup can turn it off.

Open (Rigo's call, not changed here): a new test card counts on his list but sends no phone alert;
only Needs you entries push. Pushing each card would alert him for every preview refresh.
