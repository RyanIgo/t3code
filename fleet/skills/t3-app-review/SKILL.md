---
name: t3-app-review
description: Hand the user an app or UI change to review in T3 Code's Review window. Use whenever you ask the user to look at, test, try out, approve or give feedback on a running app, a UI change, or a feature you built. Start the app on this machine and give its localhost address (the side browser runs here), then post each check as a test card on the Work Item with the app's URL and the command to restart it. Tailscale only when he asks to share it.
---

# App reviews in the Review window (T3 Code fleet fork)

The user reviews apps and UI changes in T3's Review window: this chat on the left, T3's built-in
browser on the right showing the app at its **localhost address**. That browser runs on _this_
machine (the chat's), so `http://localhost:<port>` opens directly. The window opens the newest
localhost link you post, and its app light goes green when that port is listening here.

**Localhost first, Tailscale only to share.** Don't set up a Tailscale address (`tailscale serve`,
a `.ts.net` link) unless Rigo asks to open it on his phone or share it. Then add it as a second
link, never instead of the localhost one.

**Checks are test cards on the Work Item, never a test sheet** (Rigo, 2026-12-09: test sheets are
retired). Each check is one card on the item it tests, with Pass / Fail and a note on the card.

## Steps

1. **Start the app on this machine, yourself.** Use the repo's own dev command (its CLAUDE.md or
   package.json; the same one every time), from this chat's worktree, on a free port, in the
   background, and keep its PID so you can stop it later. Check it answers:
   `curl -sI http://localhost:<port>`. If something else already listens on the port, it isn't
   yours: pick another port, never stop it.
   - Never point a dev server at the user's live data, and never kill processes by name or
     pattern; stop only the PID you started.
   - Write down the exact **start command**: one line the user can paste into a terminal on this
     machine, with the folder, the secret provider and the port, e.g.
     `cd ~/code/app/.t3/worktrees/fix-42 && doppler run -- npm run dev -- --port 5190`.
2. **Post one test card per check** with dev-desk, only what this change touched:
   `items test <#n> "<what to do>" --build <sha> --preview <the exact screen> --see "<text only the open record shows>" --pass "<what passing looks like>" --where computer|phone`.
   - Layout: a short title line, then one numbered step per line ("do this → you see that"),
     at most 6; `--pass` as one or two `-` bullets. No run-on sentences (dev-desk REFERENCE.md,
     Cards).
   - `--preview` is the exact page: the deepest route that lands on the thing to check (path and
     record id included), never the app's home page, and no links in the steps. The tool opens it,
     looks for the `--see` text and puts its picture on the card. If the screen, record,
     tab or modal has no address of its own, say so and propose making it routable.
   - Put the start command in a note on the item (`items note <#n> "Start command: …"`) so he
     can restart the app himself.
   - No Work Item for this work yet? Give the checks as a numbered list in the reply and ask
     which item they belong to (or add one to the repo's backlog).
3. **Post in your reply**, each on its own line: the app link `http://localhost:<port>/path`,
   and `Start command (if the app stopped): <start command>` in a code span.
4. **Tell the user** in one line that the checks are on the item and the Review window has the
   app, and stop. Don't keep working while they review.

## After the review

- Results come back as Work Items updates (passed / failed with a note). Fix what failed, then
  post a **new** test card for the re-test that says what changed ("Fixed: … — check …").
- **Feedback while he tests** often has screenshot links: download each and look at it. Fix it,
  or say in one line why not.
- If he says the app is down, run the start command yourself and confirm it answers.
- Stop the dev server you started (by its PID) when the review is done, and say so.
