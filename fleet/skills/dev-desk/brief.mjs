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
 * A helper's instructions for one Work Item. `item` is the hub's agent view of it; `chat` is the
 * dev thread's id; `worktree`, `branch` (the helper's own) and `dev` (the branch it merges into)
 * are optional.
 */
export function helperBrief(item, { chat, worktree, branch, dev } = {}) {
  const desk = `node ~/.claude/skills/dev-desk/desk.mjs items`;
  const at = `--chat ${chat}`;
  // Commands take the bare number: an unquoted "#9" starts a shell comment.
  const num = item.number;
  const rigo = (item.comments ?? []).filter((c) => c.by !== "agent").slice(-6);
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
    rigo.length
      ? `Rigo's latest feedback:\n${rigo.map((c) => `- ${c.kind === "result" ? `${c.outcome}: ` : ""}${c.text}`).join("\n")}`
      : "",
    images.length
      ? `Screenshots (save one with: node ~/.claude/skills/dev-desk/desk.mjs image <id> <file>, then read it): ${images.join(", ")}`
      : "",
    item.flagged === false
      ? "Release flag: OFF. Ship the change as is."
      : `Release flag: ON. Gate the visible change with useReleaseFlag("${item.flag?.name ?? item.id}") and add "${item.flag?.name ?? item.id}" to release-flags.json at stage "${item.flag?.approved ?? "dev"}".`,
    worktree ? `Work only in: ${worktree}` : "Work in your own worktree.",
    `Commit on ${branch ? `branch ${branch}` : "your own branch"}. When the project's checks pass, merge it into ${into}: pull, merge, push. If the push is rejected, pull and retry; never force-push.`,
    "No deploy or release, and no test cards: the dev thread refreshes its preview, posts the cards and deploys only a release batch Rigo approved.",
    "",
    "REQUIRED CHECK-INS (the item's page shows these to Rigo; skipping one makes the item look stalled):",
    `1. Now, before anything else: ${desk} progress ${num} building "<what you're about to do>" ${at}`,
    `2. If you can't go on (stuck, need an approval, or a question): ${desk} block ${num} stuck|approval|question "<what you need>" ${at}`,
    `   Then stop and report back; don't guess.`,
    `3. Every 15 minutes of work, or at each milestone: ${desk} progress ${num} building "<where you are>" ${at}`,
    `4. Once merged: ${desk} note ${num} "Merged into the dev branch at <sha>: <what changed, what to look at>" ${at}`,
    "   The hub tells the dev thread when you merge or block; it answers what it can and asks Rigo only his calls. You needn't message it. Then end with: the merge sha, checks run and their result, and what passing looks like for Rigo.",
    "",
    "Never mark the item done, never post test cards, never deploy, never answer for Rigo.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}
