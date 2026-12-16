import { QueryClient } from "@tanstack/react-query";

import { onHubBurst } from "./hubEvents";
import { ALL_HUB, burstOf, keysForBurst, type HubKey } from "./hubKeys";

/**
 * Fleet fork: the one cache for hub reads, and the bridge that marks its entries stale when the
 * hub's event stream says something changed.
 */
export const hubQueryClient = new QueryClient({
  defaultOptions: {
    queries: { gcTime: Number.POSITIVE_INFINITY, structuralSharing: false, retry: false },
  },
});

let bridgeUsers = 0;
let stopBursts: (() => void) | null = null;

function invalidateNow(keys: readonly HubKey[]) {
  const everything = keys.some((key) => key.length === 1);
  const unique = new Map(keys.map((key) => [JSON.stringify(key), key]));
  for (const queryKey of everything ? [ALL_HUB] : unique.values()) {
    void hubQueryClient.invalidateQueries({ queryKey });
  }
}

/** Listens to the stream while any cached hub read is on screen; returns the release. */
export function attachHubBridge(): () => void {
  bridgeUsers += 1;
  // The save's rows name what changed; its desknotes and status events add nothing.
  stopBursts ??= onHubBurst((events) => {
    invalidateNow(keysForBurst(burstOf(events)));
  });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bridgeUsers -= 1;
    if (bridgeUsers === 0) {
      stopBursts?.();
      stopBursts = null;
    }
  };
}
