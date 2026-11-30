import type { CardChatState } from "./boardCards.logic";

/** Where the agent is after a send: it hasn't started, it's working, or it has finished. */
export function sentPhase(
  sentAt: string,
  chat: Pick<CardChatState, "working" | "since"> | null,
): "waiting" | "working" | "finished" | "unknown" {
  if (!chat) return "unknown";
  if (chat.working) return "working";
  const since = chat.since ? Date.parse(chat.since) : Number.NaN;
  // Its last change came after the send and it's no longer working: that turn is done.
  if (!Number.isNaN(since) && since > Date.parse(sentAt)) return "finished";
  return "waiting";
}
