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
export function flagRule(item, nameUnflaggable) {
  const name = item.flag?.name ?? item.id;
  if (item.unflaggable)
    return `Release flag: NONE (named by the dev thread: ${item.unflaggable.reason}). Ship the change as is; it blocks every release batch until it passes or is reverted, so keep it small.`;
  if (item.flagged === false)
    return "Release flag: OFF (Rigo switched it off for this item). Ship the change as is; it blocks every release batch until it passes or is reverted.";
  return [
    `Release flag: ON (the default for every item). Put the whole change behind flag "${name}": add "${name}": { "stage": "${item.flag?.approved ?? "dev"}", "what": "<one line>", "item": "#${item.number} ${item.title}" } to release-flags.json and gate what it changes with useReleaseFlag("${name}") (a repo without release-flags.json: its own flag, off on live by default). The preview shows it; live keeps it dark until a release batch with this item turns it on.`,
    `If it can't sit behind a flag (a schema change, a shared refactor), say why before you merge: ${nameUnflaggable}. Such an item blocks every release batch until it passes or is reverted.`,
  ].join("\n");
}

/**
 * A helper's instructions for one Work Item. `item` is the hub's agent view of it; `chat` is the
 * dev thread's id; `worktree`, `branch` (the helper's own) and `dev` (the branch it merges into)
 * are optional.
 */
export function helperBrief(item, { chat, worktree, branch, dev } = {}) {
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
  const into = dev
    ? `the dev branch ${dev}`
    : "the repo's dev branch (its CLAUDE.md or `desk.mjs records` says which)";
  return [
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
    flagRule(item, `${desk} flag ${num} none "<why>" ${at}`),
    worktree ? `Work only in: ${worktree}` : "Work in your own worktree.",
    `Commit on ${branch ? `branch ${branch}` : "your own branch"}. When the project's checks pass, merge it into ${into}: pull, merge, push. If the push is rejected, pull and retry; never force-push.`,
    "No deploy or release, and no test cards: the dev thread refreshes its preview, posts the cards and deploys only a release batch Rigo approved.",
    "",
    "REQUIRED CHECK-INS (the item's page shows these to Rigo; skipping one makes the item look stalled):",
    `1. Now, before anything else: ${desk} progress ${num} building "<what you're about to do>" ${at}`,
    `2. If you can't go on (stuck, or a question): ${desk} block ${num} stuck|question "<what you need>" ${at}`,
    `   Then stop and report back; don't guess. Your questions go to the dev thread first, not to Rigo: it answers what it can and escalates only Rigo's calls. Never ask to approve a deploy or release (the hub refuses it): you never deploy.`,
    `3. Every 15 minutes of work, or at each milestone: ${desk} progress ${num} building "<where you are>" ${at}`,
    `4. Once merged: ${desk} note ${num} "Merged into the dev branch at <sha>: <what changed, what to look at>" ${at}`,
    "   The hub tells the dev thread when you merge, block or ask; you needn't message it. Then end with: the merge sha, checks run and their result, and what passing looks like for Rigo.",
    "",
    "Never mark the item done, never post test cards, never deploy, never answer for Rigo.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}
