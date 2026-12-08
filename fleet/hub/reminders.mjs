// "Remind me at my computer" (#8 stage B): a check or a need that can't be done from the phone,
// saved on the hub until Rigo is at a computer. They show in an "At your computer" group on the
// web's Now and the desktop's Needs you, and leave by themselves once the check has a result or
// what was raised is answered (or the item is closed); Rigo can clear one by hand.

import { testResults } from "./workItems.mjs";

const MAX_REMINDERS = 200;
const clip = (value, max) => String(value ?? "").slice(0, max);

/** Whether what a reminder points at is still open: the check untested, the need unanswered. */
function stillOpen(reminder, workItems) {
  if (!reminder.threadId || !reminder.itemId) return true;
  const item = (workItems?.[reminder.threadId]?.items ?? []).find(
    (entry) => entry.id === reminder.itemId,
  );
  if (!item || item.status === "done") return false;
  if (reminder.kind === "check") {
    if (!reminder.testId) return true;
    const results = testResults(item);
    return results.has(reminder.testId) && results.get(reminder.testId) === null;
  }
  return Boolean(item.blocked && !item.blocked.answeredAt);
}

/** The reminders still waiting, oldest first. `chats` maps a thread id to { environmentId }. */
export function activeReminders(doc, chats = new Map()) {
  return Object.values(doc?.computerReminders ?? {})
    .filter((reminder) => stillOpen(reminder, doc?.workItems))
    .map((reminder) => ({
      ...reminder,
      environmentId: reminder.environmentId ?? chats.get(reminder.threadId)?.environmentId ?? null,
    }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Saves (or, with `clear: true`, clears) one reminder. Body: { key, kind: "check" | "need",
 * threadId, itemId, testId?, number?, title, text, app?, chat?, environmentId? }. Rigo's alone.
 * Reminders whose check or need has settled are dropped on every change.
 */
export function changeReminder(doc, body, at) {
  if (body?.by === "agent") return { error: "Only Rigo sets reminders." };
  const key = clip(body?.key, 400);
  if (!key) return { error: "A reminder needs a key." };
  const kept = Object.fromEntries(
    Object.entries(doc.computerReminders ?? {}).filter(
      ([other, reminder]) => other !== key && stillOpen(reminder, doc.workItems),
    ),
  );
  if (body.clear !== true) {
    if (body.kind !== "check" && body.kind !== "need") return { error: "kind is check or need" };
    const text = clip(body.text, 500).trim();
    if (!text) return { error: "A reminder needs what to do." };
    if (Object.keys(kept).length >= MAX_REMINDERS) return { error: "Too many reminders." };
    kept[key] = {
      key,
      kind: body.kind,
      threadId: body.threadId ? clip(body.threadId, 300) : null,
      itemId: body.itemId ? clip(body.itemId, 100) : null,
      testId: body.testId ? clip(body.testId, 100) : null,
      number: Number.isInteger(body.number) ? body.number : null,
      title: clip(body.title, 200),
      text,
      app: body.app ? clip(body.app, 100) : null,
      chat: body.chat ? clip(body.chat, 200) : null,
      environmentId: body.environmentId ? clip(body.environmentId, 200) : null,
      at,
    };
  }
  doc.computerReminders = kept;
  return { reminders: activeReminders(doc) };
}
