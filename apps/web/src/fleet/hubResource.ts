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
/**
 * #94: how the last read went. `error` is null after a good read (or off the hub, where the
 * request answers HTML or 404); otherwise the status ("500"), "bad answer" or "unreachable".
 * `lastOkAt` is when a read last worked (ms), so a view can say "as of 3 min ago".
 */
export interface HubReadStatus {
  readonly loaded: boolean;
  readonly error: string | null;
  readonly lastOkAt: number | null;
  /** Failed reads in a row, where a reader counts them (quiet refresh on the Work Items list). */
  readonly misses?: number;
}

/** What a failed fetch reads as: a timeout or network error is "unreachable". */
export const readErrorOf = (response: Response | null): string =>
  response === null ? "unreachable" : String(response.status);

export function createHubResource<T>(
  path: string,
  parse: (body: unknown) => T,
  empty: T,
  refreshMs?: number,
  options: {
    readonly live?: boolean;
    /** #94: a parsed value that means the hub answered something this code can't read. */
    readonly invalid?: (value: T) => boolean;
    /** #94: polling runs only while this is true (default: always). */
    readonly refreshWhen?: () => boolean;
  } = {},
) {
  let value = empty;
  let status: HubReadStatus = { loaded: false, error: null, lastOkAt: null };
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

  const emit = () => {
    for (const listener of listeners) listener();
  };

  function failed(error: string) {
    if (status.error !== error) {
      status = { ...status, error };
      emit();
    }
    retrySoon();
  }

  async function load() {
    let response: Response | null = null;
    try {
      response = await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
        // Off the hub this answers HTML (or 404): not an error. Any other bad status is one.
        if (response.ok) return;
        if (response.status === 404) return retrySoon();
        return failed(readErrorOf(response));
      }
      const next = parse(await response.json());
      if (options.invalid?.(next) === true) return failed("bad answer");
      value = next;
      loaded = true;
      status = { loaded: true, error: null, lastOkAt: Date.now() };
      emit();
    } catch {
      // Not reached (timeout, network) or not JSON after all: keep what we had, try again shortly.
      failed(response?.ok === true ? "bad answer" : readErrorOf(null));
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
          if (options.refreshWhen?.() === false) return;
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
    /** #94: how the last read went, for "Couldn't load · Retry" and "as of N min ago". */
    useStatus: (): HubReadStatus =>
      useSyncExternalStore(
        subscribe,
        () => status,
        () => status,
      ),
    /** The value now, outside React. */
    current: (): T => value,
    /** How the last read went, outside React. */
    readStatus: (): HubReadStatus => status,
    subscribe,
    refresh: load,
  };
}
