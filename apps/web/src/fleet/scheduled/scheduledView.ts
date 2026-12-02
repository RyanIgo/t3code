import { useSyncExternalStore } from "react";

import type { GroupBy } from "./scheduledTable";

/** Fleet fork: how the Scheduled tasks page shows tasks, remembered in this browser. */
export type ScheduledView = { readonly mode: "list" | "table"; readonly groupBy: GroupBy };

const KEY = "t3-fleet:scheduled-view";
const DEFAULT: ScheduledView = { mode: "table", groupBy: "machine" };
const listeners = new Set<() => void>();

function read(): ScheduledView {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<ScheduledView> | null;
    return {
      mode: parsed?.mode === "list" ? "list" : "table",
      groupBy: parsed?.groupBy ?? DEFAULT.groupBy,
    };
  } catch {
    return DEFAULT;
  }
}

let current = typeof localStorage === "undefined" ? DEFAULT : read();

export function setScheduledView(next: Partial<ScheduledView>): void {
  current = { ...current, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Not remembered; the page still switches.
  }
  for (const listener of listeners) listener();
}

export function useScheduledView(): ScheduledView {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => DEFAULT,
  );
}
