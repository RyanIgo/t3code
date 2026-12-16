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

/**
 * Ticket `id` moving to "you" (`change.state === "you"`), with the rules: `change.ask`
 * ({ text, options, rec, changes, why }) is filed on its chat's Agent asks; without one, a chat
 * already asking him keeps it "you"; otherwise the line becomes a step and the state stays.
 */
export function ticketOnYou(doc, id, change, at, newId) {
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
      { at, by: "agent", id: newId, actor: chat, owner: chat },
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
