// The phone's Now (#2): what the Needs you list holds, plus what the phone shows around it — the
// questions to answer one by one (the Answer tab), open hot fix tickets, checks waiting on a
// computer (Ready to test) and what is snoozed. Built from the same Work Items and tickets; the
// web's Now and Needs you are unchanged.

import { needsList, whereFor } from "./needs.mjs";
import { itemSummary } from "./workItems.mjs";

const afterHandBack = (item, comment) => comment.at > (item.handedBackAt ?? "");

/**
 * `chats` maps a thread id to { environmentId, title }; `tickets` is the ticket list (open and
 * recently closed). Returns { needs, snoozed, snoozedNeeds, asks, hotfixes, toTest }.
 */
export function phoneNow(workItems, chats, tickets, nowMs) {
  const { needs, snoozed } = needsList(workItems, chats, nowMs);
  const asks = [];
  const toTest = [];
  const snoozedNeeds = [];
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const chat = chats.get(threadId) ?? null;
    const where = {
      threadId,
      environmentId: chat?.environmentId ?? null,
      chat: chat?.title ?? null,
      app: state?.app ?? null,
    };
    for (const item of state?.items ?? []) {
      if (item.stashed || item.status === "done") continue;
      const ref = { id: item.id, number: item.number, title: item.title };
      const raised = item.blocked;
      if (raised && !raised.answeredAt) {
        const until = raised.snoozedUntil ? Date.parse(raised.snoozedUntil) : 0;
        if (until > nowMs)
          snoozedNeeds.push({
            id: `${threadId}:${item.id}`,
            ...where,
            item: ref,
            kind: raised.kind,
            where: whereFor(raised),
            text: raised.text,
            until: raised.snoozedUntil,
          });
        else if (raised.kind === "question" && whereFor(raised) === "phone")
          asks.push({
            id: `${threadId}:${item.id}`,
            ...where,
            item: ref,
            question: null,
            text: raised.text,
            options: raised.options ?? [],
            at: raised.at,
          });
      }
      for (const card of item.comments ?? []) {
        if (card.kind !== "question" || card.answer || card.notPhoneAt || card.withdrawnAt)
          continue;
        if (!afterHandBack(item, card)) continue;
        asks.push({
          id: `${threadId}:${item.id}:${card.id}`,
          ...where,
          item: ref,
          question: card.id,
          text: card.text,
          options: card.options ?? [],
          at: card.at,
        });
      }
      const summary = itemSummary(item);
      if (summary.toTest > 0)
        toTest.push({ id: `${threadId}:${item.id}`, ...where, item: ref, toTest: summary.toTest });
    }
  }
  // A chat's questions stay together, oldest first, so the Answer tab walks them in order.
  asks.sort((a, b) => a.threadId.localeCompare(b.threadId) || a.at.localeCompare(b.at));
  snoozedNeeds.sort((a, b) => a.until.localeCompare(b.until));
  const hotfixes = (tickets ?? [])
    .filter((ticket) => ticket.type === "hotfix" && ticket.state !== "closed")
    .map((ticket) => ({
      id: ticket.id,
      app: ticket.app,
      title: ticket.title,
      who: ticket.who ?? null,
      state: ticket.state,
      waitingFor: ticket.waitingFor ?? null,
      at: ticket.updatedAt ?? ticket.createdAt ?? "",
    }));
  return { needs, snoozed, snoozedNeeds, asks, hotfixes, toTest };
}
