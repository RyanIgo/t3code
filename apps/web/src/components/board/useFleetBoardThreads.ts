import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import type { SidebarThreadSummary } from "../../types";
import { useUiStateStore } from "../../uiStateStore";
import {
  filterSidebarV2VisibleThreads,
  resolveSidebarThreadStatus,
  resolveThreadLastVisitedAt,
} from "../Sidebar.logic";
import { minuteTickToMs, resolveFleetBoardCard } from "./fleetBoard.logic";

export type BoardThread = Omit<SidebarThreadSummary, "lastVisitedAt"> & {
  readonly lastVisitedAt: string | null | undefined;
};

const ASKING = new Set(["approval", "input"]);

/**
 * The threads the board shows: the sidebar's visible threads, without settled and
 * snoozed ones unless `showSettled` or they're asking for something, with this device's last
 * visit folded in.
 */
export function useFleetBoardThreads(showSettled: boolean): {
  readonly threads: BoardThread[];
  readonly nowMs: number;
} {
  const nowMs = minuteTickToMs(useNowMinute());
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  // Render must stay pure, so snooze expiry is checked to the minute (the sidebar: to the ms).
  const nowIso = new Date(nowMs).toISOString();
  const visible = new Set(
    filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent).map((thread) => thread.id),
  );
  // A delegated chat lives under its parent, but its approvals and questions are still his.
  const boardThreads: BoardThread[] = threads
    .filter(
      (thread) =>
        visible.has(thread.id) ||
        (thread.archivedAt === null && ASKING.has(resolveSidebarThreadStatus(thread))),
    )
    .filter(
      (thread) =>
        showSettled ||
        (thread.settledOverride !== "settled" && !effectiveSnoozed(thread, { now: nowIso })) ||
        // An approval or question (its own or a subagent's) shows even on a settled or snoozed chat.
        ASKING.has(resolveSidebarThreadStatus(thread)),
    )
    .map((thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAt[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    }));
  return { threads: boardThreads, nowMs };
}

/** How many threads sit in the board's Needs me column, for badges outside the board. */
export function useFleetBoardNeedsCount(): number {
  const { threads } = useFleetBoardThreads(false);
  let count = 0;
  for (const thread of threads) {
    // Paused at the usage limit or failed: a Continue on Now, not something asking him.
    const card = resolveFleetBoardCard(thread);
    if (card.column === "needs" && card.tone !== "failed") count += 1;
  }
  return count;
}
