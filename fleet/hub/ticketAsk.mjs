// Entry rules for tickets: a ticket waiting on Rigo counts on the one
// Needs you list only through a real question. Its question is filed on the ticket chat's Agent
// asks (so it is grouped under the ticket and counted for its repo); with no question, the line
// goes on the ticket's History as a step and the ticket doesn't move to "you".

import { entryFields } from "./needTypes.mjs";
import { updateTicket } from "./projects.mjs";
import { changeItems, openChatAsks, withAsks } from "./workItems.mjs";

/** Whether chat `state` already has an entry open on Rigo's list. */
export function hasOpenEntry(state) {
  if (!state) return false;
  if ((state.items ?? []).some((item) => item.blocked && !item.blocked.answeredAt)) return true;
  for (const item of withAsks(state))
    if (
      (item.comments ?? []).some(
        (card) => card.kind === "question" && !card.answer && !card.withdrawnAt,
      )
    )
      return true;
  return openChatAsks(state).length > 0;
}

const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
/** Whether `text` is the question the ticket says it waits for (kept there as one short line). */
const isWaitedFor = (ticket, text) => {
  const waited = oneLine(ticket.waitingFor);
  return waited !== "" && oneLine(text).startsWith(waited);
};

/**
 * Whether what `ticket` waited for was answered or taken back on its chat: the question it names,
 * or one that was already open when the ticket last moved and has been settled since.
 */
function isSettled(ticket, state) {
  const moved = ticket.updatedAt ?? "";
  const asked = [...(state.chatAsks ?? [])];
  for (const item of withAsks(state)) {
    if (item.blocked) asked.push(item.blocked);
    for (const card of item.comments ?? []) if (card.kind === "question") asked.push(card);
  }
  return asked.some((ask) => {
    const at = ask.answer?.at ?? ask.answeredAt ?? ask.withdrawnAt;
    return at && (isWaitedFor(ticket, ask.text) || (ask.at <= moved && at >= moved));
  });
}

/**
 * Tickets still "you" whose chat has nothing open on his list any more, because he answered or the
 * agent took the question back, go back to their agent. In place on `doc`; run after every save, so
 * each way of answering moves the ticket. A ticket nothing was asked or answered for stays.
 */
export function settleTickets(doc, at) {
  let moved = 0;
  for (const ticket of Object.values(doc.tickets ?? {})) {
    const state = ticket.state === "you" && ticket.agent ? doc.workItems?.[ticket.agent] : null;
    if (!state || hasOpenEntry(state) || !isSettled(ticket, state)) continue;
    if (!updateTicket(doc, ticket.id, { state: "working" }, at).error) moved += 1;
  }
  return moved;
}

/**
 * Ticket `id` moving to "you" (`change.state === "you"`), with the rules: `change.ask`
 * ({ text, options, rec, changes, why }) is filed on its chat's Agent asks; without one, a chat
 * already asking him keeps it "you"; otherwise the line becomes a step and the state stays.
 */
export function ticketOnYou(doc, id, change, at, newId, { hubFlags = {} } = {}) {
  const ticket = doc.tickets?.[id];
  if (!ticket) return { error: "no such ticket" };
  const { ask, ...rest } = change;
  const chat = ticket.agent ?? null;
  if (ask) {
    if (!chat)
      return {
        error: "The ticket has no chat to ask from: take it first (ticket take <id>), then ask.",
      };
    const ruled = entryFields(ask);
    if (ruled.error) return { error: ruled.error };
    const filed = changeItems(
      doc.workItems?.[chat],
      {
        op: "ask-general",
        text: ask.text,
        options: ask.options,
        type: "question",
        rec: ask.rec,
        changes: ask.changes,
        ...(ask.why ? { why: ask.why } : {}),
        ...(ask.background ? { background: ask.background } : {}),
      },
      { at, by: "agent", id: newId, actor: chat, owner: chat, hubFlags },
    );
    if (filed.error) return { error: filed.error };
    doc.workItems ??= {};
    doc.workItems[chat] = { ...filed.state, app: filed.state.app ?? ticket.app };
    return updateTicket(doc, id, { ...rest, waitingFor: ask.text }, at, newId);
  }
  if (chat && hasOpenEntry(doc.workItems?.[chat])) return updateTicket(doc, id, rest, at, newId);
  // No question: History, not his list.
  const line = String(rest.waitingFor ?? "").trim() || "your move";
  const { state: _state, waitingFor: _waitingFor, ...others } = rest;
  const result = updateTicket(
    doc,
    id,
    { ...others, step: `For Rigo (no question): ${line}` },
    at,
    newId,
  );
  return result.error ? result : { ...result, info: true };
}
