// Pure text for `items show` (the mode banner) and `items brief` (a helper's instructions).

export const MODE_BANNERS = {
  handson:
    "Mode: HANDS-ON. Work each item yourself in this chat, one at a time; wait for his answers.",
  realtime:
    "Mode: REALTIME. Rigo keeps giving feedback: plan, hand items to helpers who merge into your dev branch (a small UI change on one screen you make yourself), and stay free for his next message; refresh your preview and post the test cards on it; deploy only a release batch Rigo approved. Stop each at test.",
  later:
    "Mode: LATER. Rigo saves feedback for later. Work only items marked HANDED OVER (he pressed Send, or the daily pickup ran): plan them, hand them to helpers who merge into your dev branch (a small UI change on one screen you make yourself), refresh your preview and post the test cards on it, stop each at test, leave a summary note; deploy only a release batch Rigo approved. Leave saved items alone.",
};

/**
 * #69, contract decision 4: every item merges behind its own flag, off on live by default; the
 * preview (a dev build) shows every flag on, and the batch's release branch turns on only the
 * passed items' flags. An item that can't sit behind one blocks every batch until it passes.
 */
export function flagRule(item, nameUnflaggable, current = null) {
  // `current` (with its flag on): the follow-up flag when the item's own one shipped, and the
  // command that records a flag on the item so the release cut and cleanup find it.
  const name = current?.next ?? item.flag?.name ?? item.id;
  if (item.unflaggable)
    return `Release flag: NONE (named by the dev thread: ${item.unflaggable.reason}). Ship the change as is; it blocks every release batch until it passes or is reverted, so keep it small.`;
  if (item.flagged !== true)
    return item.flagOff === "rigo"
      ? "Release flag: OFF (Rigo switched it off for this item). Ship the change as is; it blocks every release batch until it passes or is reverted."
      : "Release flag: NONE (the item was made before release flags existed). Ship the change as is; it blocks every release batch until it passes or is reverted.";
  return [
    ...(current?.next
      ? [
          `Its flag "${item.flag?.name ?? item.id}" already shipped in batch #${current.shippedIn} and was removed, so this follow-up goes behind a new flag. First record it on the item: ${current.record(name)}`,
        ]
      : []),
    `Release flag: ON (the default for every item). Put the whole change behind flag "${name}": add "${name}": { "stage": "${item.flag?.approved ?? "dev"}", "what": "<one line>", "item": "#${item.number} ${item.title}" } to release-flags.json and gate what it changes with useReleaseFlag("${name}") (a repo without release-flags.json: its own flag, off on live by default). The preview shows it; live keeps it dark until a release batch with this item turns it on.`,
    ...(current
      ? [
          `If you put it behind any other flag, record that one on the item before you merge (${current.record("<flag>")}): the release cut turns on only the flag the item names.`,
        ]
      : []),
    `If it can't sit behind a flag (a schema change, a shared refactor), say why before you merge: ${nameUnflaggable}. Such an item blocks every release batch until it passes or is reverted.`,
  ].join("\n");
}

/** #69 / #91: why an item has no release flag, or its flag. Legacy items never had one. */
export function flagMark(item) {
  const blocks = "blocks every batch until it passes or is reverted";
  if (item.unflaggable) return `NO FLAG (${item.unflaggable.reason}): ${blocks}`;
  if (item.flagged === true) {
    const stage = item.flag?.approved ? `=${item.flag.approved}` : "";
    return `flag #${item.flag?.name ?? item.id}${stage}`;
  }
  return item.flagOff === "rigo"
    ? `flag switched off by Rigo: ${blocks}`
    : `no release flag (made before flags existed): ${blocks}`;
}

/** #91: where a plumbing item's agent check stands. */
export function auditMark(item) {
  switch (item.summary?.audit ?? null) {
    case "checked":
      return ": passed, checked by the agent (the auditor looks at it afterwards)";
    case "held":
      return ": checked by the agent, NOT PASSED YET: something on it is still open (a question or a test card)";
    case "confirmed":
      return ": passed, auditor-confirmed";
    case "disputed":
      return ": AUDITOR DISPUTED the check: fix it and verify again";
    case "reopened":
      return ": reopened by Rigo: check it again and verify";
    default:
      return item.status === "done" ? "" : ": no agent check yet (items verify)";
  }
}

/**
 * #91: how the item passes. ui: Rigo's test card on the preview. plumbing: the dev thread's agent
 * check (items verify), which the auditor looks at afterwards; no card for Rigo.
 */
export function kindRule(item) {
  return item.kind === "plumbing"
    ? "Kind: PLUMBING (no card for Rigo). It passes on the dev thread's agent check (items verify); the auditor looks at it afterwards and can send it back. In your merge note, say exactly how to check it: the command to run and what its output shows when it works. Never record the check yourself (the hub refuses it from a helper)."
    : "Kind: UI. It passes by Rigo's test card on the dev thread's preview; in your merge note, say what to look at.";
}

/**
 * the testing ladder. The agents prove what works and record it on the item, so Rigo's
 * review is only judgment (how a new screen looks, reads and fits), never "does the button work".
 */
export function proofRule(item, desk, at) {
  const num = item.number;
  return [
    "Testing (it shows on the item's Testing section; Rigo reviews only how it looks, reads and fits, never whether it works):",
    `- Code tests: write and run them, then record them: ${desk} proof ${num} code "<what the tests cover>" --result "<command and its result line>" --build <sha> ${at}`,
    ...(item.kind === "plumbing"
      ? []
      : [
          `- End-to-end: drive the real app (the preview, or your own dev server) through the flow as a user would and record it with screenshots: ${desk} proof ${num} e2e "<the flow you walked and what you saw>" --image <file> [--image <file>] --build <sha> ${at}`,
        ]),
  ];
}

/**
 * A helper's instructions for one Work Item. `item` is the hub's agent view of it; `chat` is the
 * dev thread's id; `worktree`, `branch` (the helper's own) and `dev` (the branch it merges into)
 * are optional.
 */
export function helperBrief(
  item,
  { chat, worktree, branch, dev, fix = false, flagShipped = null } = {},
) {
  const desk = `node ~/.claude/skills/dev-desk/desk.mjs items`;
  const at = `--chat ${chat}`;
  // Commands take the bare number: an unquoted "#9" starts a shell comment.
  const num = item.number;
  const rigo = (item.comments ?? [])
    .filter((c) => c.by !== "agent" && c.kind !== "decided")
    .slice(-6);
  // #75: Rigo's decisions on the item are the record; the helper follows them.
  const decided = (item.comments ?? []).filter((c) => c.kind === "decided");
  const images = [...(item.images ?? []), ...rigo.flatMap((c) => c.images ?? [])];
  const planned = hasPlan(item);
  const into = dev
    ? `the dev branch ${dev}`
    : "the repo's dev branch (its CLAUDE.md or `desk.mjs records` says which)";
  return [
    ...(fix ? fixSection(item) : []),
    `You are a helper on Work Item #${num} (${item.type}): ${item.title}`,
    "",
    item.details ? `Details:\n${item.details}` : "",
    item.right ? `Right looks like: ${item.right}` : "",
    item.link ? `Where: ${item.link}` : "",
    decided.length
      ? `Decided (Rigo's decisions, the record; follow them over anything said elsewhere):\n${decided.map((c) => `- ${c.text}${c.source ? ` (${c.source})` : ""}`).join("\n")}`
      : "",
    rigo.length
      ? `Rigo's latest feedback:\n${rigo.map((c) => `- ${c.kind === "result" ? `${c.outcome}: ` : ""}${c.text}`).join("\n")}`
      : "",
    images.length
      ? `Screenshots (save one with: node ~/.claude/skills/dev-desk/desk.mjs image <id> <file>, then read it): ${images.join(", ")}`
      : "",
    flagRule(
      item,
      `${desk} flag ${num} none "<why>" ${at}`,
      flagShipped && { ...flagShipped, record: (flag) => `${desk} flag ${num} name ${flag} ${at}` },
    ),
    worktree ? `Work only in: ${worktree}` : "Work in your own worktree.",
    `Commit on ${branch ? `branch ${branch}` : "your own branch"}. When the project's checks pass, merge it into ${into}: pull, merge, push. If the push is rejected, pull and retry; never force-push.`,
    "No deploy or release, and no test cards: the dev thread refreshes its preview, posts the cards and deploys only a release batch Rigo approved.",
    "Other helpers share this machine's memory: run checks one at a time (never in parallel), with few test workers (e.g. --maxWorkers=2), and never a full-repo lint (the pre-commit hook lints changed files); if one is killed for memory, wait and rerun it.",
    kindRule(item),
    ...proofRule(item, desk, at),
    ...(planned ? ["", ...autonomousRun(item, desk, at)] : []),
    "",
    "REQUIRED CHECK-INS (the item's page shows these to Rigo; skipping one makes the item look stalled):",
    `1. Now, before anything else: ${desk} progress ${num} building "<what you're about to do>" ${at}`,
    `2. If you can't go on (stuck, or a question): ${desk} block ${num} stuck|question "<what you need>" ${at}`,
    planned
      ? "   Then go on with the deliverables that don't depend on the answer; stop and report back only when none are left."
      : "   Then stop and report back; don't guess.",
    `   Your question goes on Rigo's Needs you and the hub tells your dev thread, which takes it back and answers you when it's its own call; ask only what you can't settle from the brief and the code. Never ask to approve a deploy or release (the hub refuses it): you never deploy.`,
    `3. Every 15 minutes of work, or at each milestone: ${desk} progress ${num} building "<where you are>" ${at}`,
    `4. Once merged: ${desk} note ${num} "Merged into the dev branch at <sha>: <what changed, what to look at>" ${at}`,
    "   The hub tells the dev thread when you merge, block or ask; you needn't message it. Then end with: the merge sha, checks run and their result, and what passing looks like for Rigo.",
    "",
    "Never mark the item done, never post test cards, never deploy, never answer for Rigo.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** The line that starts a plan in an item's details (written by the dev thread from `items plan`). */
export const PLAN_MARK = "PLAN (deliverables)";

export const hasPlan = (item) =>
  String(item.details ?? "")
    .split("\n")
    .some((line) => line.trim().startsWith(PLAN_MARK));

/** The item's details with its plan taken out (the plan sits below Rigo's text, to the end). */
export function withoutPlan(details) {
  const lines = String(details ?? "").split("\n");
  const at = lines.findIndex((line) => line.trim().startsWith(PLAN_MARK));
  return at < 0 ? String(details ?? "") : lines.slice(0, at).join("\n").trimEnd();
}

/**
 * The rules a helper follows on a planned item, so it can work for hours without waiting: each
 * deliverable passes only on its own checks, small calls are assumed and noted, and only Rigo's
 * kinds of question stop it.
 */
function autonomousRun(item, desk, at) {
  const num = item.number;
  return [
    "AUTONOMOUS RUN (this item has a plan, in Details above: work it to the end without waiting on anyone):",
    "- At the start, and after any break or context reset: read the plan, the item's latest notes and git log on your branch, and rerun the checks of the deliverables already passed.",
    "- Work the deliverables in order, one at a time. One is done only when every one of its checks passes as written; then commit and check in:",
    `  ${desk} progress ${num} building "D<n> passes: <check> -> <what it showed>" ${at}`,
    '- Never drop or weaken a check to hide a failure. A check that is itself wrong (it tests the wrong thing, or the plan missed something) you may fix: say "Check changed: <old> -> <new>, because <why>" in your next check-in and carry on.',
    '- A small call the plan doesn\'t settle (naming, how the code is written, a detail inside what the plan describes): take the simplest choice that fits Decided, say "Assumed: <what>" in your next check-in, and keep going.',
    "- Block only for scope, security, cost, data, or something a user sees that the plan doesn't settle.",
    '- Merge once every deliverable passes; your merge note lists each deliverable with its check and result, then ends "Assumptions: … | Concerns: … | Clarifications: …" (none is fine): that is the run\'s risk list.',
  ];
}

/**
 * The dev thread's instructions for planning one Work Item into deliverables a helper can work
 * through on its own for a few hours, before `items brief` hands it off.
 */
export function planPrompt(item, { chat } = {}) {
  const desk = `node ~/.claude/skills/dev-desk/desk.mjs items`;
  const at = `--chat ${chat}`;
  const num = item.number;
  const decided = (item.comments ?? []).filter((c) => c.kind === "decided");
  const rigo = (item.comments ?? [])
    .filter((c) => c.by !== "agent" && c.kind !== "decided")
    .slice(-6);
  const today = new Date().toISOString().slice(0, 10);
  return [
    `Plan Work Item #${num} (${item.type}): ${item.title}`,
    "Goal: a plan a helper can work through on its own for a few hours, checking its own work, without stopping to ask.",
    "",
    item.details ? `Details now:\n${item.details}` : "Details now: (none)",
    item.right ? `Right looks like: ${item.right}` : "",
    decided.length ? `Decided:\n${decided.map((c) => `- ${c.text}`).join("\n")}` : "",
    rigo.length ? `Rigo's latest feedback:\n${rigo.map((c) => `- ${c.text}`).join("\n")}` : "",
    hasPlan(item)
      ? "This item already has a plan: revise it in place (keep the deliverables that passed) rather than adding a second one."
      : "",
    "",
    "Steps:",
    "1. Read the item, the repo's CLAUDE.md and the code it touches.",
    "2. Split the work into 2-8 deliverables, in build order. Each is one piece a helper can finish and check on its own in about two hours or less.",
    '3. Give every deliverable checks a machine can run: a command and what its output shows when it works, or a preview link and the text that must be on it. "Looks right" is not a check; a check that can\'t fail is not a check.',
    `4. Settle choices now, not mid-run: every open question that is Rigo's (scope, anything a user sees, data, security, cost) goes on the item, one each: ${desk} ask ${num} "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" ${at}. Hand off only the deliverables those answers don't hold up.`,
    `5. Save the plan below Rigo's text, keeping his words as they are: ${desk} update ${num} --details "<Details now, a blank line, then the plan>" ${at}`,
    `6. Hand it off as usual with ${desk} brief ${num} …; the brief sees the plan and tells the helper how to work it.`,
    "",
    "The plan (its first line must be exactly as shown):",
    `${PLAN_MARK}, ${today}`,
    "Outcome: <what Rigo gets, in one plain sentence>",
    "Out of scope: <what the helper must not do or touch>",
    "Decided: <choices already settled, with who settled them>",
    "D1 <name>: <what it adds>",
    "   Check: <command or preview link> -> <what it shows when it works>",
    "   After: <none, or D#>",
    "D2 ...",
    "When unsure: <the default for small calls in this item, e.g. follow the screen next to it>",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * Pilot (Rigo, 21 Dec): a fresh agent that didn't build a planned item reruns its plan's checks at
 * the merged build and says what passed. One shot per merge, read-only, no gate: the dev thread
 * still posts the card or the check as usual.
 */
export function evaluatorBrief(item, { chat, build, worktree, dev } = {}) {
  const desk = `node ~/.claude/skills/dev-desk/desk.mjs items`;
  const num = item.number;
  const at = build ? `at ${build}` : "at the dev branch's tip";
  const notes = (item.comments ?? [])
    .filter((c) => c.by === "agent" && (c.kind ?? "note") === "note" && c.text)
    .slice(-8);
  return [
    `You are the evaluator for Work Item #${num}: ${item.title}`,
    "You did not build it. Your job is to check it against its plan, not to fix it.",
    "",
    `Details and plan:\n${item.details ?? ""}`,
    notes.length
      ? `The helper's latest notes (look for "Assumed:" and "Check changed:"):\n${notes.map((c) => `- ${c.text}`).join("\n")}`
      : "",
    "",
    `Build to check: ${at}${dev ? ` on ${dev}` : ""}. ${worktree ? `Work only in ${worktree}, checked out at that build.` : "Check it out in your own worktree."} Read-only: no commits, no merges, no pushes.`,
    "1. Run every deliverable's Check exactly as written (a preview link: open it and look for the text). Note what each showed.",
    '2. Where the helper wrote "Check changed", judge the new check: does it still test what the deliverable promises?',
    "3. Look for one way the build misses the plan's Outcome that the checks don't catch. Say none if you find none.",
    "Don't edit code or checks, don't post test cards, don't ask Rigo, and never record items verify.",
    `Record the result in one note: ${desk} note ${num} "Evaluator ${at}: D1 pass (<what it showed>); D2 FAIL (<what it showed>, expected <what>); Changed checks: <fair | not fair, why | none>; Missed: <what, or none>" --chat ${chat}`,
    "End with the same lines.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * #85: the head of a follow-up brief after Rigo failed a card: the card, his whole note and
 * screenshots, what passing looks like, which helper chat built it, and the item's history (so
 * a fresh helper can take over when that chat is gone). Empty when no card has failed.
 */
export function fixSection(item) {
  const comments = item.comments ?? [];
  const failed = comments.findLast((c) => c.kind === "result" && c.outcome === "fail");
  // #98: a plumbing item comes back when the auditor disputed its check (newer than any fail).
  const audit = item.check?.audit;
  if (audit?.outcome === "disputed" && (!failed || String(audit.at) > String(failed.at)))
    return disputeSection(item, comments);
  if (!failed) return [];
  const card = comments.find((c) => c.id === failed.testId);
  const history = comments
    .filter((c) => c.by === "agent" && (c.kind ?? "note") === "note" && c.text)
    .slice(-6);
  return [
    `FIX: Rigo failed a check on #${item.number}. Fix what he found, then merge again; the dev thread re-tests it with a new card.`,
    `The check: ${card?.text ?? "(withdrawn)"}`,
    card?.pass ? `Passing looks like: ${card.pass}` : "",
    `His failure note (whole): ${failed.text || "(no note)"}`,
    failed.images?.length
      ? `His screenshots (save one with: node ~/.claude/skills/dev-desk/desk.mjs image <id> <file>, then read it): ${failed.images.join(", ")}`
      : "",
    item.helper
      ? `Built by helper chat ${item.helper.thread}${item.pastHelpers?.length ? ` (before it: ${item.pastHelpers.map((h) => h.thread).join(", ")})` : ""}. If you are that chat, carry on in your worktree and branch; if you are a fresh helper, start from the dev branch and the history below.`
      : "",
    history.length
      ? `History (the latest notes on the item):\n${history.map((c) => `- ${c.at ? `${String(c.at).slice(0, 16)} ` : ""}${c.text}`).join("\n")}`
      : "",
  ].filter(Boolean);
}

/** #98: the head of a follow-up brief after the auditor disputed a plumbing item's check. */
function disputeSection(item, comments) {
  const history = comments
    .filter((c) => c.by === "agent" && (c.kind ?? "note") === "note" && c.text)
    .slice(-6);
  return [
    `FIX: the auditor disputed the agent check on #${item.number}. Fix what it names, then merge again; the dev thread checks it again (items verify at the new build) and the auditor looks at that build afterwards.`,
    `The check (at ${item.check.build}): ${item.check.what}`,
    `Why it doesn't hold (the auditor, whole): ${item.check.audit.text}`,
    // The helper whose merge the check is about (the hub names it on a shared item).
    (item.check.audit.helper ?? item.helper?.thread)
      ? `Built by helper chat ${item.check.audit.helper ?? item.helper.thread}. If you are that chat, carry on in your worktree and branch; if you are a fresh helper, start from the dev branch and the history below.`
      : "",
    history.length
      ? `History (the latest notes on the item):\n${history.map((c) => `- ${c.at ? `${String(c.at).slice(0, 16)} ` : ""}${c.text}`).join("\n")}`
      : "",
  ].filter(Boolean);
}

/** A staged cut's flags that don't go on for everyone, with the stage each ships at. */
function stagedLines(release) {
  const held = Object.entries(release?.stages ?? {}).filter(([, stage]) => stage !== "everyone");
  if (!held.length) return [];
  return [
    `Ships at a staged rollout, not on for everyone: ${held.map(([name, stage]) => `${name} at ${stage} (${stage === "dev" ? "dark on live" : "the hub owner only"})`).join(", ")}. Say so in your report; don't turn them on.`,
  ];
}

/**
 * #84: the release helper's brief: deploy exactly the approved batch the dev thread handed it,
 * from its release branch, by this repo's release steps; report each step; never anything else.
 * `batch` is the hub's batch (with `release`), `chat` the dev thread, `steps` the repo's release
 * steps when found (AGENTS.md / CLAUDE.md), `worktree` where to check out the release branch.
 */
export function releaseBrief(batch, { chat, steps = null, worktree = null, goAhead = null } = {}) {
  const desk = `node ~/.claude/skills/dev-desk/desk.mjs items`;
  const at = `--chat ${chat}`;
  const release = batch.release;
  const items = (batch.items ?? []).map((n) => `#${n}`).join(", ");
  const lines = [
    `You are the release helper for release batch #${batch.number} (id ${batch.id}) of the dev thread ${chat}.`,
    batch.auto
      ? `It ships by itself (#209): every item is plumbing, checked by its agent and confirmed by the auditor, so Rigo pressed nothing: ${batch.summary} (${items || "no items"}). If the release changes a migration or production data, login, permissions or security, secrets, hosting or cost, it still needs his go-ahead: record it with deploy step "Stopped: <why>", stop, and report to the dev thread.`
      : `Rigo approved it: ${batch.summary} (${items || "no items"}).`,
    // A go-ahead he already answered (deploy wait → Approve) covers the migration or data change.
    goAhead
      ? `Rigo already gave the go-ahead for its critical change on #${goAhead.item} (${goAhead.answer}, ${goAhead.at.slice(0, 10)}): "${goAhead.text}". Don't stop for it again; carry it live.`
      : "",
    release
      ? `Deploy it from release branch ${release.branch} at ${release.commit}${release.flags?.length ? ` (flags on: ${release.flags.join(", ")})` : ""}.`
      : "Its release branch isn't cut: stop and tell the dev thread (items release cut).",
    ...stagedLines(release),
    release
      ? `Check it out on its own: git worktree add ${worktree ?? "<a path next to the repo>"} ${release.branch}. Work only there, and run pnpm install --frozen-lockfile in it before any build (a new checkout has no packages).`
      : "",
    "",
    "Steps (this repo's release steps, exactly):",
    steps ??
      "Follow the release steps in this repo's AGENTS.md / CLAUDE.md (the Dev platform's: AGENTS.md, Fleet section).",
    `Every release script takes --batch ${batch.id}. Fast-forward fleet/main (or the repo's deploy branch) with the release commit or branch, never HEAD: git push origin ${release?.commit ?? "<release commit>"}:<branch>. The guard allows only this batch.`,
    "",
    "Report as you go (the Deploys view shows it to Rigo):",
    `1. ${desk} deploy start "<first step>" --batch ${batch.id} ${at}`,
    `2. After each step: ${desk} deploy step "<what just happened>" ${at}`,
    `3. Live and verified from the system (the hub answers, the idle machines report the new commit): ${desk} deploy done "<one line: what went out>" ${at}. The hub tells Rigo and the dev thread.`,
    "   Don't wait for a busy machine: add --later <machine> for each one whose install waits for an idle chat. It installs after the release, as its own line on the deploy.",
    "   In the fleet repo, deploy done (run from the release checkout) refuses while the hub's server build is older than the release's apps/server or packages changes: run fleet/build-server.sh with the batch before the machines' Install.",
    `   It failed: ${desk} deploy failed "<why>" ${at}. The app didn't come up: put the last good release back, then ${desk} deploy rollback "<what happened>" ${at}.`,
    "4. Then end with: what went out (each item and its commit), what you verified and how, and anything left (each machine still to install; the dev thread asks for it once its chat is idle).",
    "",
    "Never: deploy anything but this batch, change code (a fix found during the release goes back to the dev thread), merge anything (the dev thread merges the release branch back and cleans up the flags), ask Rigo to approve anything (you were handed an approved batch; a critical change that needs his go-ahead: record it with deploy step, stop, and report to the dev thread), mark items done or post test cards.",
    batch.rolling
      ? "Recording it failed or rolled back ends this release: its items wait for Rigo's next press. Put the last good release back before you record it; for a build break, stop and tell the dev thread while the deploy is still open, so the fix goes on this release's branch."
      : "",
  ]
    .filter((line) => line !== "")
    .join("\n");
  return releaseWords(batch.rolling === true, lines);
}

/**
 * #84: this repo's release steps from its AGENTS.md (or CLAUDE.md) text: the line that says what
 * one release is ("one release is:"), or null.
 */
export function releaseStepsFrom(text) {
  const line = String(text ?? "")
    .split("\n")
    .find((entry) => /\bone release is:/i.test(entry));
  return line ? line.replace(/^\s*[-*]\s*/, "").trim() : null;
}

/**
 * Text about release batches in Rigo's one number ("Release 72"), when the hub runs one rolling
 * release (`hubFlags.nextRelease`). Commands (--batch, <batch #>), ids and branches stay.
 */
export function releaseWords(on, text) {
  if (!on || typeof text !== "string") return text;
  const word = (whole, rest) => (/^[A-Z]/.test(whole) ? `Release${rest}` : `release${rest}`);
  return text
    .replace(/(?<![-\w<])(?:release )?batch #?(\d+)/gi, (whole, n) => word(whole, ` ${n}`))
    .replace(/(?<![-\w<])release batch\b(?! #>)/gi, (whole) => word(whole, ""));
}

/** The rolling Next release as desk prints it: what's in it and what holds it back. */
export function nextReleaseLines(next) {
  if (!next) return [];
  const list = (numbers) => numbers.map((n) => `#${n}`).join(", ");
  return [
    `Next: Release ${next.number}: ${next.items.length ? list(next.items) : "nothing has passed yet"} · ${next.auto ? "ships by itself (all plumbing, auditor-confirmed)" : "ships when Rigo presses Deploy"}`,
    ...(next.out?.length ? [`  Rigo left out: ${list(next.out)}`] : []),
    ...(next.earlier?.length
      ? [
          `  Passed earlier, not in it: ${list(next.earlier)} (items release add <#n>, or items flag <#n> live <build> if it is live)`,
        ]
      : []),
    ...(next.blocked ?? []).map((entry) => `  Blocked: #${entry.item} ${entry.why}`),
  ];
}

/**
 * The go-ahead Rigo already answered for a batch's critical change (a deploy wait on one of its
 * items, answered and not declined), or null. A comment on the item answers it too (no answer text).
 */
export function answeredGoAhead(body, batch) {
  const numbers = new Set(batch.items ?? []);
  for (const item of body?.items ?? []) {
    const raised = item.blocked;
    if (!numbers.has(item.number) || !raised?.answeredAt) continue;
    if (!raised.deployHold && !/^Go-ahead to deploy:/.test(String(raised.text ?? ""))) continue;
    const answer = String(raised.answer ?? "Approve");
    if (/decline/i.test(answer)) continue;
    return { item: item.number, answer, at: raised.answeredAt, text: String(raised.text ?? "") };
  }
  return null;
}
