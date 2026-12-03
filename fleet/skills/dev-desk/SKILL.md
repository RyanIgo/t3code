---
name: dev-desk
description: Repo pages on the T3 fleet hub - each repo's About, Objectives, backlog, the three repo agents (front-end developer, developer, maintenance), tickets, the front-end workspace (chat, board, app) and reconciling older chats. Use when you are a repo agent or ticket agent, when asked about a repo's page, backlog, board or tickets, or when filing a bug, idea or feedback for a repo. Chats from the old Desk flow (planner, story lead, work, helper) read OLD-FLOW.md in this folder.
---

# Repo pages (T3 Code fleet fork)

Each repo has one page on the fleet hub (`https://<hub>/fleet/project?app=<app>`, all repos at `/fleet/repos`): About, Objectives, one backlog (Now, Next, Later, Parked, Done), tickets, and three agents. Agents read and change it with `node ~/.claude/skills/dev-desk/desk.mjs` (the commands below). The hub never contacts anyone outside: Rigo sends every message to a user and approves every deploy.

**Older chats** started as a planner, story lead, work chat or helper follow `OLD-FLOW.md` in this folder (the GitHub-project Desk). New work never starts that way.

## Repo pages and the three repo agents (default way of working)

Each app has a **repo page** on the hub (`<hub>/fleet/project?app=<app>`): About (vision, goals),
Objectives (Now / Next / Later), one **backlog** (errors, updates, feedback, ideas) and the
**iteration board** (Now, Parked, and the next long-lead step). Project info lives there, not in the
repo and not in GitHub issues. `docs/PROJECT.md` keeps only architecture and build knowledge.

Three agents per app; each records itself once with `role <frontend|developer|maintenance> --app "<app>"`:

| Role                              | Does                                                                                                                                                          | Doesn't                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **frontend** (Rigo leads it live) | works directly in Rigo's chat: designs, iterates, takes his feedback; keeps the iteration board; when he switches away, parks the work and sets the next step | route him to a planner, ask him to file things, make a test sheet unless he asks |
| **developer** (background)        | takes items Rigo or the frontend agent put in Now for it: refines, tests, pushes to its workstream branch; hands back to the frontend agent                   | start an item nobody put in Now                                                  |
| **maintenance** (background)      | triages errors, dependency and platform updates; files them on the backlog; fixes small items as PRs                                                          | product changes without Rigo's OK                                                |

```sh
node ~/.claude/skills/dev-desk/desk.mjs page                       # this app's page: about, objectives, board, backlog, agents
node ~/.claude/skills/dev-desk/desk.mjs page set next "<the next long-lead step>"
node ~/.claude/skills/dev-desk/desk.mjs page set now "<objective>" "<objective>"   # also next-objectives, later, vision, goals, repo <owner/name>
node ~/.claude/skills/dev-desk/desk.mjs backlog add "<title>" --kind error|update|feedback|idea --source "<where>" [--link <url>]
node ~/.claude/skills/dev-desk/desk.mjs backlog list [now|next|later|parked]
node ~/.claude/skills/dev-desk/desk.mjs backlog take <id>          # yours, into Now
node ~/.claude/skills/dev-desk/desk.mjs backlog move <id> done
node ~/.claude/skills/dev-desk/desk.mjs on "<what you're on, plain words>"
node ~/.claude/skills/dev-desk/desk.mjs ask "<a prompt Rigo can send you>"
node ~/.claude/skills/dev-desk/desk.mjs waiting "<what you need from Rigo>"   # or: waiting off
```

- Keep `on` and `ask` true at the end of every turn: they are the one line Rigo sees for you in T3.
- Capture anything worth doing later with `backlog add`, in one line. A repeated error raises its
  count instead of adding a duplicate.
- Planners, story leads, helpers and test sheets (`OLD-FLOW.md`) are the **delegate lane**: use them only
  when Rigo asks for it.

### Branches and PRs: one workstream branch, merged at checkpoints

- **frontend** and **developer** each keep their own **workstream branch** (never shared between them), one at a time, holding like items
  and their iterations. Keep pushing to it with one draft PR for the branch, not one PR per item or
  change. Reuse the open workstream branch for the next like item; start a new one only for unrelated
  work, and say so in one line first.
- The branch merges into the default branch only at a **checkpoint Rigo defines**. Then mark the PR
  ready, show it running, and ask to merge. Never open a second PR for a follow-up on the same work.
- Name the branch and its PR on the board: `on "<item> · branch <name> · <PR link>"`.
- **maintenance** and **hot-fix tickets** may open one small PR per fix.
- Every branch shares the one production database (see the shared rules on non-breaking schema).

## The front-end developer's workspace: chat, board, app

Rigo leads the front-end developer in one T3 window: the **Review window** (two-panel icon in the chat header). Top left: the repo's **board**. Bottom left: this chat. Right: the running app. Set it up at the start of every session and keep it true:

1. `node <skill>/desk.mjs page board` prints the board link (`[<app> · board](https://<hub>/a/<id>)`). Post it in your reply: the Review window shows it top left. It is the same link every time.
2. Start the app on Tailscale the `t3-app-review` way and post its `http://<machine>.<tailnet>.ts.net:<port>/<path>` link: the window shows it on the right. Re-post the deepest link when you change screens.
3. Keep the board true as you go: the item you're on in Now (`backlog take <id>`), `page set next "<step>"` whenever the next step changes.
4. The board's buttons talk to you: **Park this** → move what you're on to Parked (`backlog move <id> parked`), write the next step, say where it's saved. **Pick up where we left off** → read the board (`page show`) and say in two lines what you'll do first.

Then say one line: "Open the Review window: board top left, app on the right."

## Tickets: one expedited agent per ticket

Rigo opens a ticket on a repo page (Hot fix, Question, Issue, Request) when someone needs an answer or a fix ahead of the backlog. Each ticket gets its own chat, started by the line its card gives him to paste. If your first message is that line, you are the ticket agent:

1. `node <skill>/desk.mjs ticket take <id>`, then `ticket show <id>` to read what the person said.
2. Work it by type:
   - **Hot fix**: broken in production. Work in your own worktree off the default branch (`git worktree add`), never in the main checkout, where Rigo may be live with the front-end developer. Reproduce, fix, run the tests and db-change-reviewer, open a PR. Never merge or deploy: `ticket waiting <id> you "Ship it: <PR link>"`.
   - **Question**: answer from the code, the app and its data. Change nothing.
   - **Issue**: reproduce it. A small fix goes the hot-fix way; anything bigger goes on the backlog (`backlog add … --kind error --source "Ticket <id>"`) and the reply says so.
   - **Request**: do it if it is small and safe; otherwise put it on the backlog and say when it is likely.
3. After each real step: `ticket step <id> "<what I did, in plain words>"`. Put the branch and PR on it: `ticket branch <id> <branch>`, `ticket link <id> <url>`.
4. **You never contact the person.** Write the reply for Rigo to send: `ticket draft <id> "<reply>"`. Write it to the person, not to Rigo: short, plain, no code words, what changed and what they do next. When Rigo pastes their answer in, it shows in `ticket show`.
5. When you need Rigo for anything else: `ticket waiting <id> you "<what, in one line>"`. Waiting on the person: `ticket waiting <id> them "<what>"`.
6. When it is done and Rigo has sent the last reply: `ticket close <id> "<how it ended>"`. Closing files it on the repo's backlog as done; the same problem again raises that item's count.

Every deploy and every message to a user goes through Rigo. Tickets are opened only by Rigo.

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
