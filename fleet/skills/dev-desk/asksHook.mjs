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
    return found.map((text) => oneLine(text)).filter((text) => text && !text.endsWith(":"));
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
 * The Work Item numbers a line points at, ignoring the numbers inside PR and issue links (and,
 * with `skipBatches`, #98, release batch numbers: "batch #6" is no Work Item).
 */
export function itemRefs(text, { skipBatches = false } = {}) {
  let plain = String(text ?? "").replace(/\[(?:PR|Issue)\b[^\]]*\]/gi, "");
  if (skipBatches) plain = plain.replace(BATCH_REF, " ");
  return [...plain.matchAll(/(?<![\w/])#(\d+)\b/g)].map((match) => Number(match[1]));
}

const BATCH_REF = /\bbatch(?:es)?\s+#?\d+/gi;
/** #98 gap 8: the release batch numbers a line names ("approve batch #6"). */
export const batchRefs = (text) =>
  [...String(text ?? "").matchAll(/\bbatch(?:es)?\s+#?(\d+)/gi)].map((match) => Number(match[1]));

/**
 * The questions in this turn's reply that the turn filed nowhere (#54). A line that only points
 * at Work Items already waiting on Rigo (an untested card, a raised block) is filed already.
 */
export function unfiledQuestions({ asks, startedAt, reply, waiting = [], batches = null }) {
  const raisedNow = (asks ?? []).some(
    (ask) => ask.kind !== "chat" && startedAt && ask.at && ask.at >= startedAt,
  );
  if (raisedNow) return [];
  const already = new Set(waiting);
  // #98 gap 8: release batches already on Rigo's list for his Approve (`null`: an older hub).
  const proposed = Array.isArray(batches) ? new Set(batches) : null;
  const open = (text, refs) => refs.length === 0 || !refs.every((number) => already.has(number));
  return questionsInReply(reply).flatMap((text) => {
    if (!proposed) return open(text, itemRefs(text)) ? [text] : [];
    // Only the part of the line that asks him to approve a batch he already has is filed (the
    // hub lists each for his Approve); a separate question on the same line still counts.
    const rest = lineParts(text)
      .filter((part) => {
        const named = batchRefs(part);
        return !(named.length > 0 && named.every((number) => proposed.has(number)));
      })
      .join(" ")
      .trim();
    if (!rest) return [];
    const kept = rest === text.trim() ? text : rest;
    // What's left beside an approval is an ask only if it asks something ("…?", or a request
    // of a few words), not a trailing "on the hub" or "thanks".
    if (kept !== text && !kept.includes("?") && kept.split(/\s+/).length < 4) return [];
    return open(kept, itemRefs(kept, { skipBatches: true })) ? [kept] : [];
  });
}

/**
 * #98: a reply line split into its separate asks: sentences, and clauses joined by a dash, a
 * semicolon or ", and" / ", also" / ", plus".
 */
export function lineParts(text) {
  return String(text ?? "")
    .split(/(?<=[?!.;])\s+|\s+[—–-]\s+|,\s*(?:and|also|plus)\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * #76: the asks from before this turn that are due a reminder: never reminded (`remindedAt`, the
 * hub's record shared with its settle check), or Rigo has written in the chat since the last one.
 * Once per ask per Rigo message; nothing new from him, nothing to say.
 */
export function asksToRemind({ asks, startedAt, rigoSpokeAt = null }) {
  const spoke = rigoSpokeAt ? Date.parse(rigoSpokeAt) : Number.NaN;
  return (asks ?? []).filter((ask) => {
    if (startedAt && ask.at && ask.at >= startedAt) return false;
    if (!ask.remindedAt) return true;
    return !Number.isNaN(spoke) && spoke > Date.parse(ask.remindedAt);
  });
}

/**
 * The Stop hook's answer: null (let the turn end) or { decision: "block", reason }. Only in a T3
 * chat, never on the hook's own continuation (stop_hook_active: once per turn). The agent owns its
 * asks: it files each new question on a Work Item (that is what reaches Rigo) and clears the ones
 * that are settled; the hook only reminds it.
 */
export function stopHookDecision({
  input,
  threadId,
  asks,
  startedAt,
  reply,
  waiting = [],
  rigoSpokeAt = null,
  batches = null,
}) {
  if (!threadId || input?.stop_hook_active) return null;
  const older = asksToRemind({ asks, startedAt, rigoSpokeAt });
  const unfiled = unfiledQuestions({ asks, startedAt, reply, waiting, batches });
  if (older.length === 0 && unfiled.length === 0) return null;
  const reason = [];
  if (unfiled.length > 0)
    reason.push(
      `Before you finish: your reply asks Rigo ${unfiled.length === 1 ? "this" : "these"}, and nothing reached him (he may never read the chat):`,
      ...unfiled.map((text) => `- "${text}"`),
      'File each one now, in one short line, on its Work Item: `items ask <#n> "<question>" "<choice>" "<choice>"` or `items block <#n> approval|question "<what you need>"`; one not about a single item goes on Agent asks: `items ask-general "<question>" "<choice>" "<choice>"`. That puts it on his Needs you list and phone; clear it yourself once he answers. If none needs an answer from him, run `asks none`. Otherwise they go to his Needs you list as they are (on Agent asks when they name no item).',
    );
  if (older.length > 0)
    reason.push(
      `${reason.length > 0 ? "Also" : "Before you finish"}: this chat still has ${older.length === 1 ? "this" : "these"} in Rigo's court.`,
      ...older.map(
        (ask) =>
          `- ${ask.label}: "${oneLine(ask.text)}" → clear: \`${ask.clear}\` · rewrite: \`${ask.rewrite}\``,
      ),
      "Clear each one he answered or this turn settled. Rewrite any that changed, in one short line. Leave the rest.",
    );
  reason.push("Then finish; don't mention this check.");
  return { decision: "block", reason: reason.join("\n") };
}

/**
 * The last resort (#54), on the hook's continuation: the questions it flagged still reach Rigo
 * when the agent filed nothing and didn't say none needed an answer.
 */
export function backupQuestions({ pending, asks, handled }) {
  if (!pending || handled || !Array.isArray(pending.questions)) return [];
  const filed = (asks ?? []).some((ask) => ask.kind !== "chat" && ask.at && ask.at >= pending.at);
  return filed ? [] : pending.questions;
}

/**
 * #90: where the end-of-turn check's backup questions go. A question that names no Work Item is
 * filed on the chat's pinned Agent asks entry (`general`); one that names an item stays a "from
 * chat" ask (`chat`).
 */
export function splitBackup(questions) {
  const general = [];
  const chat = [];
  for (const text of questions ?? []) (itemRefs(text).length === 0 ? general : chat).push(text);
  return { general, chat };
}

/**
 * #90: the chat's pinned Agent asks entry in `items show`: its open questions (ids for unask,
 * helper questions waiting on the dev thread) and Rigo's latest decisions there.
 */
export function agentAsksLines(general) {
  if (!general) return [];
  const comments = general.comments ?? [];
  const open = comments.filter((c) => c.kind === "question" && !c.answer && !c.withdrawnAt);
  const decided = comments.filter((c) => c.kind === "decided").slice(-5);
  if (open.length === 0 && decided.length === 0) return [];
  const lines = [`\nAgent asks (questions not about one item; ref "asks")`];
  for (const card of open)
    lines.push(
      `      ${card.routed && !card.escalatedAt ? "HELPER QUESTION (with you: answer or escalate)" : card.skipped ? "open question (Rigo skipped it for now: still open)" : "open question"} ${card.id.slice(0, 8)}: ${card.text}${card.options?.length ? `  [${card.options.join(" | ")}]` : ""}`,
    );
  for (const entry of decided)
    lines.push(
      `      DECIDED ${entry.at.slice(0, 10)}: ${entry.text}${entry.source ? ` (${entry.source})` : ""}`,
    );
  return lines;
}
