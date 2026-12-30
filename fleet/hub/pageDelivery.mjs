// A page's Send reaches the chat that published it, even after it finished: queued as a wake its
// machine collects (GET /fleet/wake), so the page can say whether the lead got it.

/** Presses of the same text by the same person this close together are one send. */
export const REPEAT_MS = 10_000;
/** A queued delivery older than this is no longer handed out (the hub's wake limit). */
export const DELIVERY_KEEP_MS = 24 * 60 * 60_000;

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
  // A living doc's own message (a comment, an editing session): already written for the agent.
  if (submission.notice) return submission.text;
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
export function recordSubmission(
  artifact,
  { at, by, text, id, target, round = null, notice = false },
) {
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
    ...(typeof round === "number" ? { round } : {}),
    ...(notice ? { notice: true } : {}),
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

/** A sketch round's most screens: Rigo marks a few at a time, not eight. */
export const MAX_SKETCH_SCREENS = 4;

/** The round a mockup page says on its body (`<body data-round="2">`), or null. */
export function pageRound(html) {
  const body = /<body\b[^>]*\bdata-round=["']?(\d+)/i.exec(String(html ?? ""));
  return body ? Number(body[1]) : null;
}

/** How many marked screens (`<section data-screen>`) a mockup page has. */
export const pageScreens = (html) =>
  (
    String(html ?? "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .match(/<section\b[^>]*\bdata-screen=/gi) ?? []
  ).length;

/**
 * Drops queued marks the lead already acted on (mutates): sent for an earlier round than the page
 * now shows, or sent before the lead read the page's marks. Returns whether anything changed.
 */
export function dropActedOn(artifact) {
  let changed = false;
  const round = artifact?.round ?? null;
  const readAt = artifact?.leadReadAt ? Date.parse(artifact.leadReadAt) : null;
  for (const submission of artifact?.submissions ?? []) {
    if (submission.delivery?.status !== "queued" || submission.notice) continue;
    const reason =
      round !== null && typeof submission.round === "number" && submission.round < round
        ? `the lead already moved on to round ${round}`
        : readAt !== null && Date.parse(submission.at) <= readAt
          ? "the lead already read these marks"
          : null;
    if (!reason) continue;
    submission.delivery = { ...submission.delivery, status: "dropped", reason };
    changed = true;
  }
  return changed;
}
