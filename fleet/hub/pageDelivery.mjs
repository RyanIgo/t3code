// A page's Send reaches the chat that published it, even after it finished: queued as a wake its
// machine collects (GET /fleet/wake), so the page can say whether the lead got it.
// Behind release flag 7ff1c3dcbb67 (on for a preview hub); HUB_PAGE_DELIVERY=on|off overrides.

export const FLAG = "7ff1c3dcbb67";

/** Presses of the same text by the same person this close together are one send. */
export const REPEAT_MS = 10_000;
/** A queued delivery older than this is no longer handed out (the hub's wake limit). */
export const DELIVERY_KEEP_MS = 24 * 60 * 60_000;

/** Whether page delivery is on: always on a preview hub; on live once a batch turned it on. */
export function pageDeliveryOn({ environment, flags, override } = {}) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return true;
  const stage = flags?.flags?.[FLAG]?.stage;
  return stage === "everyone" || stage === "me";
}

/**
 * Where a submission goes: the publishing chat when a machine reports it and collects wakes;
 * otherwise undeliverable, with the reason in plain words.
 *
 * @param {{ thread?: { threadId?: string } | null }} artifact
 * @param {{ thread: (id: string) => ({ title?: string, archived?: boolean, machine?: string } | null), collects: (id: string) => boolean }} chats
 */
export function deliveryTarget(artifact, chats) {
  const threadId = artifact?.thread?.threadId;
  if (!threadId) {
    return {
      status: "undeliverable",
      reason: "The page doesn't record which chat published it.",
      to: null,
    };
  }
  const chat = chats.thread(threadId);
  if (!chat) {
    return {
      status: "undeliverable",
      reason: "The chat that published this page isn't on any machine the hub can see.",
      to: { threadId, title: null, machine: null },
    };
  }
  const to = { threadId, title: chat.title ?? null, machine: chat.machine ?? null };
  if (chat.archived) {
    return {
      status: "undeliverable",
      reason: "The chat that published this page is archived.",
      to,
    };
  }
  if (!chats.collects(threadId)) {
    return {
      status: "undeliverable",
      reason: `${chat.machine ?? "Its machine"} isn't picking up hub messages right now.`,
      to,
    };
  }
  return { status: "queued", to };
}

/** The message the publishing chat receives. */
export function deliveryText(artifact, submission, pageUrl) {
  return [
    `[Hub] ${submission.by ?? "Someone"} sent this from your page "${artifact.title}"${pageUrl ? ` (${pageUrl})` : ""}:`,
    "",
    submission.text || "(no text)",
    "",
    `Act on it as the lead. The page's saved state: node ~/.claude/skills/t3-artifacts/artifact.mjs read ${artifact.id}`,
  ].join("\n");
}

/**
 * Records a submission on the artifact (mutates it). A repeat of the last one (same person, same
 * text, within REPEAT_MS) is not recorded again: the earlier one is returned with `repeat: true`.
 *
 * @returns {{ submission: object, repeat: boolean }}
 */
export function recordSubmission(artifact, { at, by, text, id, target }) {
  const last = artifact.submissions?.at(-1);
  if (
    last &&
    last.by === by &&
    last.text === text &&
    Date.parse(at) - Date.parse(last.at) < REPEAT_MS
  ) {
    return { submission: last, repeat: true };
  }
  const submission = {
    at,
    by,
    text,
    ...(target ? { delivery: { id: `fleet-wake:page-${id}`, ...target } } : {}),
  };
  artifact.submissions = [...(artifact.submissions ?? []), submission].slice(-50);
  return { submission, repeat: false };
}

/** Queued deliveries on this artifact for the given chats, as wake jobs (oldest first). */
export function deliveryJobs(artifact, hasThread, now, pageUrl) {
  return (artifact?.submissions ?? [])
    .filter(
      (submission) =>
        submission.delivery?.status === "queued" &&
        hasThread(submission.delivery.to?.threadId) &&
        now - Date.parse(submission.at) < DELIVERY_KEEP_MS,
    )
    .map((submission) => ({
      id: submission.delivery.id,
      threadId: submission.delivery.to.threadId,
      text: deliveryText(artifact, submission, pageUrl),
      mode: "queue",
      at: submission.at,
    }));
}

/** Marks the acknowledged deliveries delivered (mutates). Returns whether anything changed. */
export function markDelivered(artifact, ids, at) {
  let changed = false;
  for (const submission of artifact?.submissions ?? []) {
    if (submission.delivery?.status === "queued" && ids.has(submission.delivery.id)) {
      submission.delivery = { ...submission.delivery, status: "delivered", deliveredAt: at };
      changed = true;
    }
  }
  return changed;
}

/** Whether the artifact still has a delivery waiting. */
export const hasQueued = (artifact) =>
  (artifact?.submissions ?? []).some((submission) => submission.delivery?.status === "queued");
