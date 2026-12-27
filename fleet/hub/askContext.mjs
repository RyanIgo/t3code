// Everything that reaches Rigo carries the four context lines, so he can
// answer without opening the chat: where it sits (the hub writes it: charter › milestone › item),
// what this is (--why), what happened so far (--background) and what his answer starts (--changes).

import { milestoneOf } from "./charters.mjs";
import { isAskWrite } from "./plainAsks.mjs";

/** Whether this write reaches Rigo and so needs its context: an ask, a block, a review, a card. */
export function needsContext(body) {
  if (body?.op === "comment" && (body.kind === "review" || body.kind === "test")) return true;
  return isAskWrite(body);
}

const said = (value) =>
  (Array.isArray(value) ? value : [value]).some((line) => String(line ?? "").trim());

/** What this ask or review is missing of its context lines, as the refusal Rigo's agent reads; else null. */
export function contextGap(body) {
  const missing = [
    !said(body?.why) && '--why "<what this is, in one sentence>"',
    !said(body?.background) && '--background "<what happened so far> | <more>"',
    !said(body?.changes) && '--changes "<what Rigo\'s answer starts>"',
  ].filter(Boolean);
  if (missing.length === 0) return null;
  return `Refused: an ask or review carries its context so Rigo can answer without the chat (#229). Add ${missing.join(", ")}. The hub adds where it sits (charter › milestone › item) itself.`;
}

/** Where an ask sits, as Rigo reads it: "Charter #<n> <title> › M<k> › #<n> <title>". */
export function whereItSits(item, items, { general = false } = {}) {
  if (general || !item || item.general)
    return "Where it sits: this chat's Agent asks (no one item)";
  const milestone = milestoneOf(item, items);
  const parts = [
    milestone ? `Charter #${milestone.charter.number} ${milestone.charter.title}` : null,
    milestone?.label ?? null,
    `#${item.number} ${item.title}`,
  ].filter(Boolean);
  return `Where it sits: ${parts.join(" › ")}`.slice(0, 300);
}

/** `entry`'s background with where it sits on top (once). */
export function withWhere(entry, where) {
  if (!entry || !where) return;
  const rest = (entry.background ?? []).filter((line) => !line.startsWith("Where it sits: "));
  entry.background = [where, ...rest];
}
