import { useSyncExternalStore } from "react";

import { onHubChange } from "./hubEvents";

const QUICK_RETRIES = 3;
const QUICK_RETRY_MS = 3000;

/**
 * Fleet fork: a value read from the fleet hub (same origin), shared by every component that uses
 * it. Off the hub the request fails or answers HTML, and the value stays `empty`.
 *
 * `live` (#7): also re-read whenever the hub's notes change (hubEvents), for views of Work Items,
 * needs and counts; `refreshMs` polling stays on as the fallback.
 */
export function createHubResource<T>(
  path: string,
  parse: (body: unknown) => T,
  empty: T,
  refreshMs?: number,
  options: { readonly live?: boolean } = {},
) {
  let value = empty;
  let started = false;
  const listeners = new Set<() => void>();
  let stopLive: (() => void) | null = null;
  let loaded = false;
  let quickRetries = 0;

  // #62: a first read that fails tries again a few times within seconds, not on the next poll.
  function retrySoon() {
    if (loaded || quickRetries >= QUICK_RETRIES) return;
    quickRetries += 1;
    setTimeout(() => void load(), QUICK_RETRY_MS * quickRetries);
  }

  async function load() {
    try {
      const response = await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
        // Off the hub this answers HTML; only an error status is worth a quick retry.
        if (!response.ok) retrySoon();
        return;
      }
      value = parse(await response.json());
      loaded = true;
      for (const listener of listeners) listener();
    } catch {
      // Not reached (timeout, network): keep what we had and try again shortly.
      retrySoon();
    }
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    if (options.live === true && stopLive === null) stopLive = onHubChange(() => void load());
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
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && stopLive !== null) {
        stopLive();
        stopLive = null;
      }
    };
  }

  return {
    useValue: (): T =>
      useSyncExternalStore(
        subscribe,
        () => value,
        () => value,
      ),
    /** One derived value; re-renders only when it changes, so return a primitive. */
    useSelect: <S>(select: (value: T) => S): S =>
      useSyncExternalStore(
        subscribe,
        () => select(value),
        () => select(value),
      ),
    refresh: load,
  };
}
