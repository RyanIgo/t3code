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

/** The text of this turn's last reply (the assistant's final text), from the transcript. */
export function lastReplyText(transcript) {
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
    if (entry?.type === "user") {
      const content = entry.message?.content;
      const prompt =
        typeof content === "string" ||
        (Array.isArray(content) && content.some((part) => part?.type === "text"));
      if (prompt && !entry.isMeta) return "";
      continue;
    }
    if (entry?.type !== "assistant") continue;
    const parts = Array.isArray(entry.message?.content) ? entry.message.content : [];
    const text = parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

const NEEDS_YOU = /^\s*(?:#+\s*)?(?:\*\*)?needs you(?:\*\*)?\s*:?\s*(?:\*\*)?\s*(.*)$/i;
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*•])\s+(.+)$/;

/**
 * What a reply asks Rigo (#54): the items of its "Needs you" list, or, with no list, the
 * questions in its last paragraph. Plain text, one line each.
 */
export function questionsInReply(reply) {
  const lines = String(reply ?? "").split("\n");
  const start = lines.findIndex((line) => NEEDS_YOU.test(line));
  if (start !== -1) {
    const found = [];
    const inline = NEEDS_YOU.exec(lines[start])[1].trim();
    if (inline)
      found.push(...inline.split(/\s+(?=\d+[.)]\s)/).map((part) => part.replace(LIST_ITEM, "$1")));
    for (const line of lines.slice(start + 1)) {
      if (!line.trim()) {
        if (found.length > 0) break;
        continue;
      }
      const item = LIST_ITEM.exec(line);
      if (item) found.push(item[1]);
      else if (/^\s{2,}\S/.test(line) && found.length > 0) continue;
      else break;
    }
    return found.map((text) => oneLine(text)).filter(Boolean);
  }
  const paragraphs = String(reply ?? "")
    .trim()
    .split(/\n\s*\n/);
  const last = paragraphs.at(-1) ?? "";
  if (/```/.test(last)) return [];
  return last
    .split(/(?<=[?])\s+|\n/)
    .map((part) => part.replace(LIST_ITEM, "$1").trim())
    .filter((part) => part.endsWith("?"))
    .map((part) => oneLine(part));
}

/**
 * The Stop hook's answer: null (let the turn end) or { decision: "block", reason }. Only in a T3
 * chat, never on the hook's own continuation (stop_hook_active: once per turn), and only for asks
 * raised before this turn began (one the agent just raised stands by definition).
 */
/** The questions in this turn's reply that the turn filed nowhere (#54). */
export function unfiledQuestions({ asks, startedAt, reply }) {
  const raisedNow = (asks ?? []).some(
    (ask) => ask.kind !== "chat" && startedAt && ask.at && ask.at >= startedAt,
  );
  return raisedNow ? [] : questionsInReply(reply);
}

export function stopHookDecision({ input, threadId, asks, startedAt, reply, reported = false }) {
  if (!threadId || input?.stop_hook_active) return null;
  const older = (asks ?? []).filter(
    (ask) => ask.kind !== "chat" && (!startedAt || !ask.at || ask.at < startedAt),
  );
  // #54: a question to Rigo left only in the reply never reaches him; the hook has already put
  // it on his Needs you list ("From chat") when `reported`; the agent files it on its item.
  const unfiled = unfiledQuestions({ asks, startedAt, reply });
  if (older.length === 0 && unfiled.length === 0) return null;
  const reason = [];
  if (unfiled.length > 0)
    reason.push(
      `Before you finish: your reply asks Rigo ${unfiled.length === 1 ? "this" : "these"}, and you filed nothing this turn (he may never read the chat):`,
      ...unfiled.map((text) => `- "${text}"`),
      reported
        ? 'Each is now on his Needs you list as "From chat" (`desk.mjs asks` shows them with their ids). Where one belongs to a Work Item, file it there in one short line (`items ask <#n> "<question>" "<choice>" "<choice>"` or `items block <#n> approval|question "<what you need>"`) and clear the chat copy (`items chat-ask-clear <id>`). Clear any that needs no answer.'
        : 'File each one in one short line: `items ask <#n> "<question>" "<choice>" "<choice>"` or `items block <#n> approval|question "<what you need>"` on its Work Item. Skip any that is only a suggestion with no answer needed.',
    );
  if (older.length > 0)
    reason.push(
      `${reason.length > 0 ? "Also" : "Before you finish"}: this chat still has ${older.length === 1 ? "this" : "these"} in Rigo's court.`,
      ...older.map(
        (ask) =>
          `- ${ask.label}: "${oneLine(ask.text)}" → clear: \`${ask.clear}\` · rewrite: \`${ask.rewrite}\``,
      ),
      "Clear each one this turn (or the chat) settled. Rewrite any that changed, in one short line. Leave the rest.",
    );
  reason.push("Then finish; don't mention this check.");
  return { decision: "block", reason: reason.join("\n") };
}
