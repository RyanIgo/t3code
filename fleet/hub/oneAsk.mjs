// #95 (Rigo, 2026-12-10, choice 3 "A"): agents ask Rigo only on a Work Item or the chat's Agent asks
// entry. `decide` and the chat's "waiting on you" line are refused, the open ones move to Agent
// asks, and one Needs you number counts questions, approvals, problems and test cards.
// Behind release flag b01e1da62773: on a preview hub, and on live once a batch turns it on.

import { changeItems, HOLD_STATUSES, itemSummary, withAsks } from "./workItems.mjs";

export const ONE_ASK_FLAG = "b01e1da62773";

/** Whether #95's one place for questions is on: always on a preview hub; on live once released. */
export function oneAskOn({ environment, flags, override }) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return true;
  const stage = flags?.flags?.[ONE_ASK_FLAG]?.stage;
  return stage === "everyone" || stage === "me";
}

const DESK = "node ~/.claude/skills/dev-desk/desk.mjs";
/** Where to ask instead: printed by desk.mjs and by the hub's refusal. */
export const ASK_INSTEAD = [
  "Ask Rigo on the Work Item instead (#95):",
  `  about one item:      ${DESK} items ask <#n> "<question>" "<choice>" "<choice>"`,
  `  blocked on him:      ${DESK} items block <#n> question|approval|stuck "<what you need>"`,
  `  not about one item:  ${DESK} items ask-general "<question>" "<choice>" "<choice>"`,
].join("\n");

/**
 * Why an agent's raw notes write is refused under #95, or null: a new or changed `decide` card,
 * or a chat setting its "waiting on you" line. Clearing a waiting line is allowed.
 */
export function retiredAskError(changes) {
  for (const { section, key, before, after } of changes) {
    // Removing an old card is fine; adding or changing one isn't (the hub's own move skips this).
    if (section === "decisions" && key !== "" && after !== null)
      return `Refused: "decide" is retired.\n${ASK_INSTEAD}`;
    if (section === "work" && key !== "") {
      const was = before?.waitingOnRigo ?? null;
      const now = after?.waitingOnRigo ?? null;
      if (now && now !== was)
        return `Refused: the chat's "waiting on you" line is retired.\n${ASK_INSTEAD}`;
    }
  }
  return null;
}

/** A decide card as one Agent asks question: its question, why and fallback, and its choices. */
function decisionQuestion(decision) {
  const parts = [String(decision.question ?? "").trim()];
  if (decision.why) parts.push(`Why: ${decision.why}`);
  if (decision.recommended) parts.push(`Recommended: ${decision.recommended}`);
  if (decision.fallback) parts.push(`If no answer: ${decision.fallback}`);
  const options = (decision.options ?? []).filter(
    (option) => typeof option === "string" && option.trim(),
  );
  return { text: parts.filter(Boolean).join("\n"), options };
}

/**
 * Moves what the retired ways left open onto each chat's Agent asks entry, in place on `doc` (the
 * notes): unanswered `decide` cards (marked `movedTo: "asks"`) and every "waiting on you" line
 * (cleared). Safe to run again: a moved card is skipped and an open question isn't filed twice.
 */
export function moveRetiredAsks(doc, at) {
  const moved = { decisions: 0, waiting: 0 };
  doc.workItems ??= {};
  const ask = (threadId, body, id) => {
    const result = changeItems(doc.workItems[threadId], body, {
      at,
      by: "agent",
      id,
      actor: threadId,
    });
    if (result.error) return false;
    doc.workItems[threadId] = result.state;
    return true;
  };
  for (const [id, decision] of Object.entries(doc.decisions ?? {})) {
    if (!decision || decision.answer || decision.movedTo || !decision.threadId) continue;
    const { text, options } = decisionQuestion(decision);
    if (!text) continue;
    const body =
      options.length >= 2
        ? { op: "ask-general", text, options }
        : { op: "ask-general", questions: [text], fromChat: true };
    if (!ask(decision.threadId, body, `d-${id}`.slice(0, 40))) continue;
    doc.decisions[id] = { ...decision, movedTo: "asks", movedAt: at };
    moved.decisions += 1;
  }
  for (const [threadId, work] of Object.entries(doc.work ?? {})) {
    const text = typeof work?.waitingOnRigo === "string" ? work.waitingOnRigo.trim() : "";
    if (!text) continue;
    const body = { op: "ask-general", questions: [`Waiting on you: ${text}`], fromChat: true };
    if (!ask(threadId, body, `w-${Date.parse(at) || 0}`)) continue;
    doc.work[threadId] = { ...work, waitingOnRigo: null, updatedAt: at };
    moved.waiting += 1;
  }
  return moved;
}

/** Test cards waiting on Rigo: the same items the phone's Ready to test lists. */
export function testCardsWaiting(workItems) {
  let cards = 0;
  for (const state of Object.values(workItems ?? {}))
    for (const item of withAsks(state)) {
      if (item.stashed || item.status === "done" || HOLD_STATUSES.includes(item.status)) continue;
      cards += itemSummary(item).toTest;
    }
  return cards;
}

/**
 * The one Needs you number (#95) and its groups, from the Needs you list and the test cards:
 * Answer (questions), Approve (approvals, release batches), Problems (stuck, stalled, failed
 * deploys, auditor findings), Test (test cards). A "deployed" notice is an FYI, not counted.
 */
export function needsYouCount(needs, testCards) {
  const count = { total: 0, answer: 0, approve: 0, problems: 0, test: testCards };
  for (const need of needs) {
    if (need.deployed !== undefined) continue;
    if (need.kind === "question") count.answer += 1;
    else if (need.kind === "approval") count.approve += 1;
    else count.problems += 1;
  }
  count.total = count.answer + count.approve + count.problems + count.test;
  return count;
}
