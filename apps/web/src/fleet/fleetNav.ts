import { Option, Schema } from "effect";
import { useSyncExternalStore } from "react";

/**
 * Fleet fork: the hub lists its admin pages at /fleet/nav (fleet/hub/server.mjs, HUB_PAGES).
 * Only a build served by the hub gets an answer; anywhere else the list stays empty.
 */
const FleetNavItem = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  label: Schema.String,
  icon: Schema.optional(Schema.String),
});
export type FleetNavItem = typeof FleetNavItem.Type;

const decodeNav = Schema.decodeUnknownOption(Schema.Struct({ items: Schema.Array(FleetNavItem) }));

export function parseFleetNav(body: unknown): readonly FleetNavItem[] {
  return Option.match(decodeNav(body), {
    onNone: () => [],
    onSome: ({ items }) => items.filter((item) => item.path.startsWith("/fleet/")),
  });
}

let items: readonly FleetNavItem[] = [];
let requested = false;
const listeners = new Set<() => void>();

async function load() {
  try {
    const response = await fetch("/fleet/nav", {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
    items = parseFleetNav(await response.json());
    for (const listener of listeners) listener();
  } catch {
    // Not on a hub, or it can't be reached: no fleet pages.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!requested) {
    requested = true;
    void load();
  }
  return () => listeners.delete(listener);
}

export function useFleetNav(): readonly FleetNavItem[] {
  return useSyncExternalStore(
    subscribe,
    () => items,
    () => items,
  );
}

export function useFleetNavItem(id: string): FleetNavItem | undefined {
  return useFleetNav().find((item) => item.id === id);
}
