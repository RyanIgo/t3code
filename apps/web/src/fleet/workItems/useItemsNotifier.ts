import { type ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect, useEffectEvent, useState } from "react";

import { useAppMessageSender } from "../../components/review/reviewWindow";
import type { ChatRoleType } from "../phoneRepos/phoneReposData";
import { useReleaseFlag } from "../releaseFlags";
import { itemsChangedMessage, type ItemsMeta, nextPickup, type WorkItem } from "./workItems";
import { changeWorkItems, freshWorkItems } from "./workItemsStore";
import { agentMode, TYPED_REALTIME_FLAG } from "./workLine";

/** How long Rigo's changes must sit still before the agent is told, so a burst is one message. */
const ITEMS_QUIET_MS = 10_000;
/** How often an open Later chat checks whether its daily pickup is due. */
const PICKUP_CHECK_MS = 60_000;

// Per chat: the change version the agent was last told about, so a busy chat is told once.
const told = new Map<string, number>();

/**
 * Fleet fork: tells the chat's agent about Rigo's Work Items changes, after a pause (Hands-on,
 * Realtime). Later sends nothing on its own: `handOver` sends saved feedback now, and the daily
 * pickup hands it all over at his set time while this chat is open.
 */
export function useItemsNotifier(
  threadRef: ScopedThreadRef,
  items: ReadonlyArray<WorkItem>,
  meta: ItemsMeta,
  /** No machine has the chat (#61): nothing is sent. */
  offline = false,
  /** The chat's type from its repo page (a typed chat is told Realtime); undefined while loading. */
  role: ChatRoleType | null | undefined = null,
) {
  const key = scopedThreadKey(threadRef);
  const send = useAppMessageSender(offline ? null : key);
  const typedRealtime = useReleaseFlag(TYPED_REALTIME_FLAG);
  const later = meta.mode === "later";
  // The change to tell about, or null when the agent is up to date; a new change restarts the wait.
  // When the chat's machine collects the hub's wakes, the hub tells the agent instead.
  const waitingFor =
    !later && !meta.hubWakes && meta.humanVersion > Math.max(meta.agentSeen, meta.toldVersion)
      ? meta.humanVersion
      : null;
  const saved = later ? items.filter((item) => item.unread.length > 0 && !item.handedAt) : [];
  const [now, setNow] = useState(() => new Date());
  const pickupAt = nextPickup(meta.laterTime, meta.lastPickupAt, now);

  const tell = async () => {
    if (send === undefined) return;
    // Another window (or the agent's own read) may already have covered this: ask the hub, so a
    // stale tab never re-sends old changes or the wrong mode.
    const fresh = await freshWorkItems(threadRef.threadId);
    const version = fresh.meta.humanVersion;
    const covered = Math.max(fresh.meta.agentSeen, fresh.meta.toldVersion);
    if (fresh.meta.mode === "later" || fresh.meta.hubWakes || covered >= version) return;
    if ((told.get(key) ?? 0) >= version) return;
    const mode = typedRealtime ? agentMode(role, fresh.meta.mode) : fresh.meta.mode;
    const message = itemsChangedMessage(fresh.items, mode);
    if (message === null) return;
    told.set(key, version);
    try {
      await send(message);
      await changeWorkItems(threadRef.threadId, { op: "told", version }).catch(() => undefined);
    } catch {
      told.delete(key);
    }
  };

  const handOver = async (itemId?: string) => {
    if (send === undefined) return;
    const chosen = itemId === undefined ? saved : saved.filter((item) => item.id === itemId);
    const message = itemsChangedMessage(chosen, "later");
    if (message === null) return;
    await changeWorkItems(
      threadRef.threadId,
      itemId === undefined ? { op: "handover" } : { op: "handover", item: itemId },
    );
    await send(message);
  };

  const notify = useEffectEvent(async () => {
    await tell();
  });
  const checkPickup = useEffectEvent(() => {
    const at = new Date();
    setNow(at);
    if (
      !meta.hubWakes &&
      saved.length > 0 &&
      nextPickup(meta.laterTime, meta.lastPickupAt, at) <= at
    )
      void handOver().catch(() => undefined);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a quiet-period timer before telling the agent
  useEffect(() => {
    if (waitingFor === null) return;
    const timer = window.setTimeout(() => void notify(), ITEMS_QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [waitingFor]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Later's daily pickup clock while this chat is open
  useEffect(() => {
    if (!later) return;
    const timer = window.setInterval(() => checkPickup(), PICKUP_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [later]);

  return {
    /** Later: items whose feedback is saved and not handed over yet. */
    saved: saved.length,
    /** Later: when the saved feedback is picked up if nobody hands it over first. */
    pickupAt,
    now,
    /** Whether the chat can be messaged from this window. */
    canSend: send !== undefined,
    handOver,
    /** Sends Rigo's own message to the chat (a status check). */
    ask: async (text: string) => {
      if (send !== undefined) await send(text);
    },
  };
}
