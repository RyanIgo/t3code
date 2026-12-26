// A preview hub starts from a snapshot of the live hub, so a chat on another machine (or one
// started since) isn't in it. On demand it copies that one chat's Work Items from the live hub,
// marked as a copy: the preview shows it and refuses changes to it.

const THREAD = /^[A-Za-z0-9_:-]{6,80}$/;

/** Whether `threadId` can name a chat. */
export const isThreadId = (threadId) => THREAD.test(String(threadId ?? ""));

/**
 * One chat's slice of the hub's document, from either the live hub's `?chat=` answer or (an older
 * live hub) its whole store export. null when the live hub has no Work Items for it.
 */
export function chatSlice(answer, threadId) {
  const slice = answer?.chat ?? {
    workItems: answer?.document?.workItems?.[threadId] ?? null,
    work: answer?.document?.work?.[threadId] ?? null,
  };
  return slice?.workItems ? { workItems: slice.workItems, work: slice.work ?? null } : null;
}

/** Puts the copied chat into the preview's document (mutates), marked read-only. */
export function putCopy(doc, threadId, slice, { from, at }) {
  doc.workItems ??= {};
  doc.workItems[threadId] = { ...slice.workItems, copiedFrom: { hub: from, at } };
  if (slice.work) {
    doc.work ??= {};
    doc.work[threadId] = slice.work;
  }
}

/** Why a change to this chat is refused on the preview, or null. */
export function copyError(doc, threadId) {
  return doc?.workItems?.[threadId]?.copiedFrom
    ? "This chat is a read-only copy from the live hub, there to look at on the preview; change it on the live hub."
    : null;
}
