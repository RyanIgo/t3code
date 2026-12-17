import { useSyncExternalStore } from "react";

import { type MeFilter, NO_FILTER } from "./meList.logic";

/**
 * The Me list's filter, shared by the list and the page that walks it with J / K. Kept only while
 * T3 is open: a filter he forgot must not hide what waits on him tomorrow.
 */
let filter: MeFilter = NO_FILTER;
const listeners = new Set<() => void>();

export function setMeFilter(next: MeFilter): void {
  filter = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useMeFilter = (): MeFilter =>
  useSyncExternalStore(
    subscribe,
    () => filter,
    () => NO_FILTER,
  );
