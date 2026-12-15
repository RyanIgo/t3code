import { QueryObserver } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { hubStreamOpen, onHubChange } from "./hubEvents";
import { keyForPath } from "./hubKeys";
import { attachHubBridge, hubQueryClient, hubQueryPathOn, onHubPathChange } from "./hubQueryClient";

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

export interface HubResourceOptions<T> {
  readonly live?: boolean;
  /** #94: a parsed value that means the hub answered something this code can't read. */
  readonly invalid?: (value: T) => boolean;
  /** #94: polling runs only while this is true (default: always). */
  readonly refreshWhen?: () => boolean;
  /** Always the hand-written store: whoami decides the cache's release flag, so it can't use it. */
  readonly legacy?: boolean;
  /** Called with each good read (whoami tells the flag check whether this viewer is an owner). */
  readonly onRead?: (value: T) => void;
}

/** What a store starts from when a resource moves to the other store. */
type Seed<T> = { readonly value: T; readonly status: HubReadStatus } | null;

/** What both stores give the hooks: a value, a read status, and a way to listen and re-read. */
interface HubStore<T> {
  readonly current: () => T;
  readonly readStatus: () => HubReadStatus;
  readonly subscribe: (listener: () => void) => () => void;
  readonly refresh: () => Promise<void>;
  /** Stops its timers and listeners; used when the resource moves to the other store. */
  readonly dispose: () => void;
}

export function createHubResource<T>(
  path: string,
  parse: (body: unknown) => T,
  empty: T,
  refreshMs?: number,
  options: HubResourceOptions<T> = {},
) {
  // The store is chosen at first use, and chosen again when the flag's answer changes (the owner
  // check answering at the Me stage): its listeners and last value move to the new store.
  let store: HubStore<T> | null = null;
  let onQuery = false;
  const subscriptions = new Set<{ readonly listener: () => void; stop: () => void }>();
  const build = (query: boolean, seed: Seed<T>): HubStore<T> =>
    query
      ? createQueryStore(path, parse, empty, refreshMs, options, seed)
      : createLegacyStore(path, parse, empty, refreshMs, options, seed);
  const choose = () => options.legacy !== true && hubQueryPathOn();
  function rechoose() {
    if (store === null || choose() === onQuery) return;
    const old = store;
    for (const entry of subscriptions) entry.stop();
    old.dispose();
    onQuery = !onQuery;
    store = build(onQuery, { value: old.current(), status: old.readStatus() });
    for (const entry of subscriptions) entry.stop = store.subscribe(entry.listener);
    for (const entry of subscriptions) entry.listener();
  }
  const use = (): HubStore<T> => {
    if (store === null) {
      onQuery = choose();
      store = build(onQuery, null);
      if (options.legacy !== true) onHubPathChange(rechoose);
    }
    return store;
  };
  const subscribe = (listener: () => void) => {
    const entry = { listener, stop: use().subscribe(listener) };
    subscriptions.add(entry);
    return () => {
      entry.stop();
      subscriptions.delete(entry);
    };
  };
  const current = (): T => use().current();
  const readStatus = (): HubReadStatus => use().readStatus();

  return {
    useValue: (): T => useSyncExternalStore(subscribe, current, current),
    /** One derived value; re-renders only when it changes, so return a primitive. */
    useSelect: <S>(select: (value: T) => S): S =>
      useSyncExternalStore(
        subscribe,
        () => select(current()),
        () => select(current()),
      ),
    /** #94: how the last read went, for "Couldn't load · Retry" and "as of N min ago". */
    useStatus: (): HubReadStatus => useSyncExternalStore(subscribe, readStatus, readStatus),
    /** The value now, outside React. */
    current,
    /** How the last read went, outside React. */
    readStatus,
    subscribe,
    refresh: (): Promise<void> => use().refresh(),
  };
}

/** The hand-written store, kept for when the shared cache's release flag is off. */
function createLegacyStore<T>(
  path: string,
  parse: (body: unknown) => T,
  empty: T,
  refreshMs: number | undefined,
  options: HubResourceOptions<T>,
  seed: Seed<T>,
): HubStore<T> {
  let value = seed?.value ?? empty;
  let status: HubReadStatus = seed?.status ?? { loaded: false, error: null, lastOkAt: null };
  let started = false;
  const listeners = new Set<() => void>();
  let stopLive: (() => void) | null = null;
  let loaded = status.loaded;
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const onVisible = () => {
    if (document.visibilityState === "visible") void load();
  };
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
    if (disposed) return;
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
      options.onRead?.(next);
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
        timer = setInterval(() => {
          if (options.refreshWhen?.() === false) return;
          if (document.visibilityState === "visible") void load();
        }, refreshMs);
        document.addEventListener("visibilitychange", onVisible);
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

  function dispose() {
    disposed = true;
    listeners.clear();
    stopLive?.();
    stopLive = null;
    if (timer !== null) {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    }
  }

  return { current: () => value, readStatus: () => status, subscribe, refresh: load, dispose };
}

type ReadOutcome<T> =
  | { readonly kind: "value"; readonly value: T; readonly etag: string | null }
  | { readonly kind: "unchanged" | "keep" | "missing" }
  | { readonly kind: "error"; readonly error: string };

/**
 * The store on the shared cache: one query per hub path, re-read when the event stream marks its
 * key stale (hubQueryClient). Its timer runs only while the stream is down, or for views that
 * aren't live. It sends the last ETag, and a 304 keeps the cached value.
 */
function createQueryStore<T>(
  path: string,
  parse: (body: unknown) => T,
  empty: T,
  refreshMs: number | undefined,
  options: HubResourceOptions<T>,
  seed: Seed<T>,
): HubStore<T> {
  const queryKey = keyForPath(path);
  const live = options.live === true;
  let status: HubReadStatus = seed?.status ?? { loaded: false, error: null, lastOkAt: null };
  if (seed?.status.loaded === true) hubQueryClient.setQueryData<T>(queryKey, seed.value);
  let etag: string | null = null;
  let quickRetries = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const current = (): T => hubQueryClient.getQueryData<T>(queryKey) ?? empty;

  async function read(): Promise<ReadOutcome<T>> {
    let response: Response | null = null;
    try {
      response = await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        headers: etag === null ? {} : { "If-None-Match": etag },
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 304) return { kind: "unchanged" };
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
        // Off the hub this answers HTML (or 404): not an error. Any other bad status is one.
        if (response.ok) return { kind: "keep" };
        if (response.status === 404) return { kind: "missing" };
        return { kind: "error", error: readErrorOf(response) };
      }
      const next = parse(await response.json());
      if (options.invalid?.(next) === true) return { kind: "error", error: "bad answer" };
      return { kind: "value", value: next, etag: response.headers.get("etag") };
    } catch {
      return { kind: "error", error: response?.ok === true ? "bad answer" : readErrorOf(null) };
    }
  }

  // A first read that fails tries again a few times within seconds, not on the next poll.
  function retrySoon() {
    if (status.loaded || quickRetries >= QUICK_RETRIES) return;
    quickRetries += 1;
    setTimeout(() => void refresh(), QUICK_RETRY_MS * quickRetries);
  }

  async function queryFn(): Promise<T> {
    const outcome = await read();
    switch (outcome.kind) {
      case "value":
        etag = outcome.etag;
        status = { loaded: true, error: null, lastOkAt: Date.now() };
        emit();
        options.onRead?.(outcome.value);
        return outcome.value;
      case "unchanged":
        status = { loaded: true, error: null, lastOkAt: Date.now() };
        emit();
        return current();
      case "missing":
        retrySoon();
        return current();
      case "keep":
        return current();
      case "error":
        if (status.error !== outcome.error) {
          status = { ...status, error: outcome.error };
          emit();
        }
        retrySoon();
        throw new Error(outcome.error);
    }
  }

  const observer = new QueryObserver<T, Error, T, T, typeof queryKey>(hubQueryClient, {
    queryKey,
    queryFn,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    notifyOnChangeProps: ["data"],
  });

  async function refresh(): Promise<void> {
    await observer.refetch();
  }

  function tick() {
    if (options.refreshWhen?.() === false) return;
    if (document.visibilityState !== "visible") return;
    if (live && hubStreamOpen()) return;
    void refresh();
  }

  let stop: (() => void) | null = null;
  function start() {
    const stopObserver = observer.subscribe(emit);
    const stopBridge = live ? attachHubBridge() : null;
    const timer = refreshMs === undefined ? null : setInterval(tick, refreshMs);
    stop = () => {
      stopObserver();
      stopBridge?.();
      if (timer !== null) clearInterval(timer);
    };
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    if (stop === null) start();
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && stop !== null) {
        stop();
        stop = null;
      }
    };
  }

  function dispose() {
    listeners.clear();
    stop?.();
    stop = null;
  }

  return { current, readStatus: () => status, subscribe, refresh, dispose };
}
