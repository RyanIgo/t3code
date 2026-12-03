import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

/**
 * Fleet fork: T3 opens on the chat Rigo last had open, not a new draft. That is the live,
 * unarchived chat with the newest visit; null when he has opened none.
 */
export function lastOpenedChat(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  localVisits: Readonly<Record<string, string>>,
): EnvironmentThreadShell | null {
  let best: { thread: EnvironmentThreadShell; at: number } | null = null;
  for (const thread of threads) {
    if (thread.archivedAt) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const visited = resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisits[key]);
    const at = visited ? Date.parse(visited) : Number.NaN;
    if (Number.isNaN(at)) continue;
    if (best === null || at > best.at) best = { thread, at };
  }
  return best?.thread ?? null;
}
