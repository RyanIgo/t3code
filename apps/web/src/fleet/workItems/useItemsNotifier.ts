import { type ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect, useEffectEvent } from "react";

import { useAppMessageSender } from "../../components/review/reviewWindow";
import { itemsChangedMessage, type ItemsMeta, type WorkItem } from "./workItems";

/** How long Rigo's changes must sit still before the agent is told, so a burst is one message. */
const ITEMS_QUIET_MS = 10_000;

// Per chat: the change version the agent was last told about, so a busy chat is told once.
const told = new Map<string, number>();

/**
 * Fleet fork: when Rigo changes this chat's Work Items (here or on another device) and stops
 * for a moment, send the chat's agent one message naming what changed and how to work it. In
 * Queue mode nothing is sent on its own: `sendQueue` hands the saved batch over. The hub knows
 * what the agent has read; reading clears it.
 */
export function useItemsNotifier(
  threadRef: ScopedThreadRef,
  items: ReadonlyArray<WorkItem>,
  meta: ItemsMeta,
) {
  const key = scopedThreadKey(threadRef);
  const send = useAppMessageSender(key);
  // The change to tell about, or null when the agent is up to date; a new change restarts the wait.
  const waitingFor = meta.humanVersion > meta.agentSeen ? meta.humanVersion : null;

  const queued = items.filter((item) => item.unread.length > 0).length;
  const tell = async () => {
    if (send === undefined || (told.get(key) ?? 0) >= meta.humanVersion) return;
    const message = itemsChangedMessage(items, meta.mode);
    if (message === null) return;
    told.set(key, meta.humanVersion);
    try {
      await send(message);
    } catch {
      told.delete(key);
    }
  };
  const notify = useEffectEvent(async () => {
    if (meta.mode === "queue") return;
    await tell();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a quiet-period timer before telling the agent
  useEffect(() => {
    if (waitingFor === null) return;
    const timer = window.setTimeout(() => void notify(), ITEMS_QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [waitingFor]);

  return {
    /** Items with feedback the agent hasn't read. */
    queued,
    /** Whether the chat can be messaged from this window. */
    canSend: send !== undefined,
    sendQueue: tell,
  };
}
