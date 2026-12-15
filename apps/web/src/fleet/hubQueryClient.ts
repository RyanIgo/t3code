import { QueryClient } from "@tanstack/react-query";

import { onHubEvent, type HubStreamEvent } from "./hubEvents";
import { ALL_HUB, keysFor, parseHubChange, type HubKey } from "./hubKeys";
import { flagOn, RELEASE_FLAGS } from "./releaseFlagStage";

/**
 * Fleet fork: the one cache for hub reads, and the bridge that marks its entries stale when the
 * hub's event stream says something changed. Gated by its release flag (hubResource).
 */
const HUB_QUERY_FLAG = "b72269624f83";

export const hubQueryClient = new QueryClient({
  defaultOptions: {
    queries: { gcTime: Number.POSITIVE_INFINITY, structuralSharing: false, retry: false },
  },
});

let owner = false;
let forced: boolean | null = null;
const pathListeners = new Set<() => void>();

/**
 * onHub says whether this viewer is a hub owner (the flag's Me stage). A change makes each hub
 * resource choose its store again, so a read made before the owner check answered moves over.
 */
export function setHubOwner(next: boolean): void {
  if (next === owner) return;
  owner = next;
  for (const listener of pathListeners) listener();
}

/** Calls `listener` when the flag's answer may have changed; returns the unsubscribe. */
export function onHubPathChange(listener: () => void): () => void {
  pathListeners.add(listener);
  return () => pathListeners.delete(listener);
}

/** Tests run both paths; null goes back to the release flag. */
export function forceHubQueryPath(on: boolean | null): void {
  forced = on;
}

/** Whether new hub resources read through the shared cache (the flag's own stage rule). */
export function hubQueryPathOn(): boolean {
  if (forced !== null) return forced;
  return flagOn(RELEASE_FLAGS.get(HUB_QUERY_FLAG)?.stage, {
    devBuild: import.meta.env.DEV,
    owner,
  });
}

/** A burst of changes (one tap often writes twice) is one re-read per key. */
const SETTLE_MS = 150;
const pending = new Map<string, HubKey>();
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let bridgeUsers = 0;
let stopEvents: (() => void) | null = null;

function flush() {
  settleTimer = null;
  const keys = [...pending.values()];
  pending.clear();
  const everything = keys.some((key) => key.length === 1);
  for (const queryKey of everything ? [ALL_HUB] : keys) {
    void hubQueryClient.invalidateQueries({ queryKey });
  }
}

/** Marks `keys` stale after a short pause that folds a burst together. */
function invalidateHubKeys(keys: readonly HubKey[]): void {
  for (const key of keys) pending.set(JSON.stringify(key), key);
  settleTimer ??= setTimeout(flush, SETTLE_MS);
}

/** The keys one stream event makes stale; a reconnect or a notes save re-reads everything. */
function keysForEvent(event: HubStreamEvent): HubKey[] {
  if (event.topic === "status") return keysFor({ resource: "status" });
  if (event.topic === "changes") {
    const change = parseHubChange(event.data);
    return change === null ? [ALL_HUB] : keysFor(change);
  }
  return [ALL_HUB];
}

/** Listens to the stream while any cached hub read is on screen; returns the release. */
export function attachHubBridge(): () => void {
  bridgeUsers += 1;
  stopEvents ??= onHubEvent((event) => invalidateHubKeys(keysForEvent(event)));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bridgeUsers -= 1;
    if (bridgeUsers === 0 && stopEvents !== null) {
      stopEvents();
      stopEvents = null;
    }
  };
}
