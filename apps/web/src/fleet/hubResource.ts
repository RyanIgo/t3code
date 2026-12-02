import { useSyncExternalStore } from "react";

/**
 * Fleet fork: a value read from the fleet hub (same origin), shared by every component that uses
 * it. Off the hub the request fails or answers HTML, and the value stays `empty`.
 */
export function createHubResource<T>(
  path: string,
  parse: (body: unknown) => T,
  empty: T,
  refreshMs?: number,
) {
  let value = empty;
  let started = false;
  const listeners = new Set<() => void>();

  async function load() {
    try {
      const response = await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
        return;
      value = parse(await response.json());
      for (const listener of listeners) listener();
    } catch {
      // Not on a hub, or it can't be reached: keep what we had.
    }
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    if (!started) {
      started = true;
      void load();
      if (refreshMs !== undefined) {
        setInterval(() => {
          if (document.visibilityState === "visible") void load();
        }, refreshMs);
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") void load();
        });
      }
    }
    return () => listeners.delete(listener);
  }

  return {
    useValue: (): T =>
      useSyncExternalStore(
        subscribe,
        () => value,
        () => value,
      ),
    refresh: load,
  };
}
