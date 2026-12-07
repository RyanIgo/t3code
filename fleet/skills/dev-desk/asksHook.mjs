// The end-of-turn check (#6, stale asks): desk.mjs `asks --hook` runs as a Claude Stop hook in
// every chat on a fleet machine. It reads what this chat still has in Rigo's court and, when
// something is open, asks the agent once to clear what the turn settled. Pure parts, for tests.

/** When the current turn began: the last message a person (or a wake) sent, from the transcript. */
export function turnStartedAt(transcript) {
  const lines = String(transcript ?? "")
    .trim()
    .split("\n")
    .reverse();
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type !== "user" || entry.isMeta || typeof entry.timestamp !== "string") continue;
    const content = entry.message?.content;
    // Tool results come back as "user" entries too; a prompt is text.
    const prompt =
      typeof content === "string" ||
      (Array.isArray(content) && content.some((part) => part?.type === "text"));
    if (prompt) return entry.timestamp;
  }
  return null;
}

const oneLine = (text, max = 140) => {
  const line = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * The Stop hook's answer: null (let the turn end) or { decision: "block", reason }. Only in a T3
 * chat, never on the hook's own continuation (stop_hook_active: once per turn), and only for asks
 * raised before this turn began (one the agent just raised stands by definition).
 */
export function stopHookDecision({ input, threadId, asks, startedAt }) {
  if (!threadId || input?.stop_hook_active) return null;
  const older = (asks ?? []).filter((ask) => !startedAt || !ask.at || ask.at < startedAt);
  if (older.length === 0) return null;
  const lines = older.map(
    (ask) =>
      `- ${ask.label}: "${oneLine(ask.text)}" → clear: \`${ask.clear}\` · rewrite: \`${ask.rewrite}\``,
  );
  return {
    decision: "block",
    reason: [
      `Before you finish: this chat still has ${older.length === 1 ? "this" : "these"} in Rigo's court.`,
      ...lines,
      "Clear each one this turn (or the chat) settled. Rewrite any that changed, in one short line. Leave the rest. Then finish; don't mention this check.",
    ].join("\n"),
  };
}
