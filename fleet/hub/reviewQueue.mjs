// The review queue. Finished work that needs Rigo's desk time, apart from Needs you: test
// cards waiting for Pass / Fail, and mockups and sheets waiting for his marks. One row per card,
// with where to do it (phone or computer), the build it tests and how long it has waited.

import { agentName, itemsApp } from "./needs.mjs";
import { pendingTests } from "./workItems.mjs";

/** A hub page's id from its link (…/a/<id>), or null. */
export function pageIdOf(link) {
  const match = /\/a\/([A-Za-z0-9_-]{6,})(?:[/?#]|$)/.exec(String(link ?? ""));
  return match ? match[1] : null;
}

/** A mockup or sheet still waiting for marks. */
export const openReview = (comment) =>
  comment.kind === "review" && !comment.doneAt && !comment.withdrawnAt;

/**
 * The queue's rows: `workItems` thread id → items state, `chats` thread id → { environmentId,
 * title, machine }, `apps`: chatSummary's projectApps. A held item still lists its cards: it is
 * often waiting on exactly these marks. Oldest first within a chat; chats in thread order.
 */
export function reviewRows(workItems, chats, apps = new Map()) {
  const rows = [];
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const chat = chats.get(threadId) ?? null;
    const where = {
      threadId,
      environmentId: chat?.environmentId ?? null,
      chat: chat?.title ?? state?.chatTitle ?? null,
      app: itemsApp(state, apps),
      agent: agentName(state),
      machine: chat?.machine ?? null,
    };
    for (const item of state?.items ?? []) {
      if (item.stashed || item.status === "done") continue;
      const ref = { id: item.id, number: item.number, title: item.title };
      for (const card of pendingTests(item))
        rows.push({
          id: `${threadId}:${item.id}:${card.id}`,
          ...where,
          item: ref,
          kind: "test",
          card: card.id,
          text: card.text ?? "",
          ...(card.judge ? { judge: card.judge } : {}),
          where: card.where ?? null,
          build: card.build ?? null,
          link: card.preview ?? null,
          pass: card.pass ?? null,
          images: card.images ?? [],
          checkedAt: card.check?.at ?? null,
          unchecked: card.unchecked ?? null,
          live: card.type === "post-release",
          at: card.at,
        });
      for (const card of (item.comments ?? []).filter(openReview))
        rows.push({
          id: `${threadId}:${item.id}:${card.id}`,
          ...where,
          item: ref,
          kind: card.review,
          card: card.id,
          text: card.text ?? "",
          where: card.where ?? null,
          build: null,
          link: card.link ?? null,
          pass: null,
          at: card.at,
        });
    }
  }
  return rows.sort((a, b) => a.threadId.localeCompare(b.threadId) || a.at.localeCompare(b.at));
}

/**
 * Marks sent on a hub page close the review cards that link to it (posted before the marks).
 * Changes `workItems` in place; returns how many closed.
 */
export function closeReviewsForPage(workItems, pageId, at, by) {
  let closed = 0;
  for (const state of Object.values(workItems ?? {})) {
    let touched = false;
    for (const item of state?.items ?? [])
      for (const card of item.comments ?? []) {
        if (!openReview(card) || pageIdOf(card.link) !== pageId || card.at > at) continue;
        card.doneAt = at;
        card.doneBy = by;
        card.doneReason = "marks sent";
        touched = true;
        closed += 1;
      }
    if (touched) state.version = (state.version ?? 0) + 1;
  }
  return closed;
}
