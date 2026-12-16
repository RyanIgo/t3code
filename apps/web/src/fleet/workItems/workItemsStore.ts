import { useEffect, useState, useSyncExternalStore } from "react";

import { postHub } from "../hubPost";
import { readErrorOf, revOf, type HubReadStatus } from "../hubResource";
import {
  hubHelloSeen,
  hubStreamOpen,
  noteHubRead,
  onHubBurst,
  signalHubChange,
} from "../hubEvents";
import { burstOf, burstTouchesChat, type HubBurst } from "../hubKeys";
import { useReleaseFlag } from "../releaseFlags";
import {
  openDeploy,
  optimisticItems,
  parseItemsMeta,
  parseWorkItems,
  type ItemsMeta,
  type WorkItem,
} from "./workItems";
import { isDelta, mergeItemsDelta, pageReadQuery } from "./workItemsDelta";
import { WHOLE_ITEMS_MAX } from "../../../../../fleet/hub/leanRules.mjs";

/**
 * Fleet fork: each chat's Work Items, read from the hub and shared by every component showing
 * them. Refreshes when the hub says its notes changed (hubEvents, #7), every few seconds while the
 * tab is visible as the fallback, and right after every change made here. A status change shows
 * at once (optimistic) and is put back if the hub refuses it.
 */
interface Store {
  items: ReadonlyArray<WorkItem>;
  meta: ItemsMeta;
  /** The repo page's app this chat belongs to, as the hub knows it. */
  app: string | null;
  /** Which of the repo's agents the chat is ("Front-end developer"); null when it's none. */
  agent: string | null;
  loaded: boolean;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
  stopLive: (() => void) | null;
  /** Changes sent and not yet answered: a read that started before one lands would undo it. */
  pending: number;
  /** Bumped by each change, so a read that started before it is dropped. */
  generation: number;
  /** #94: the last read's failure ("500", "bad answer", "unreachable"), null after a good one. */
  error: string | null;
  /** #94: when a read last worked (ms). */
  lastOkAt: number | null;
  /** Bumped on every emit, so views re-render on an error as well as on new items. */
  version: number;
  /** Quiet refresh (flag below): one read at a time, and failures counted in a row. */
  quiet: boolean;
  /** The read on its way, which polls and hub events join instead of starting another. */
  inFlight: Promise<void> | null;
  /** One more read, after the one on its way, for callers that need an answer from after now. */
  queued: Promise<void> | null;
  /** Failed reads in a row since the last good one. */
  misses: number;
  /** The hub's notes version the shown items were read at (x-hub-rev), null when unknown. */
  rev: number | null;
  /** The read on its way (any mode), so a burst waits for it before deciding to read. */
  reading: Promise<void> | null;
  /** This tab's own change on its way, which reads again when the hub answers. */
  changing: Promise<unknown> | null;
  /** When a read last started, for the slow poll while the event stream is down. */
  lastReadAt: number;
  /** The last good read's ETag, sent so an unchanged list answers 304, not 1 MB. */
  etag: string | null;
  /**
   * The last lean read's whole body (changes-only answers merge into it); null when the
   * last read wasn't lean, so the next one asks whole.
   */
  raw: Record<string, unknown> | null;
  /** Items open here, which the lean list sends whole (with their history). */
  full: Set<string>;
  /** Flag below: follow the other chats this read shows, and re-read during a release. */
  follow: boolean;
  /**
   * Other chats whose saves change this read: the chat the hub answered for (a chat its
   * record moved away from reads the new one) and the dev threads that handed this chat a batch.
   */
  alsoThreads: ReadonlyArray<string>;
}

/** Release flag: quiet refresh for the Work Items list. */
const QUIET_REFRESH_FLAG = "c820938ef151";

/** Quiet refresh: the list is about 1 MB, so a read on a busy hub gets this long. */
const QUIET_READ_TIMEOUT_MS = 20_000;

/** #94: a change the hub hasn't answered in this long is given up and put back. */
export const WRITE_TIMEOUT_MS = 15_000;

/** #94: what a timed-out change says (the store re-reads, so the screen shows what the hub has). */
export const WRITE_TIMEOUT_MESSAGE =
  "The hub didn't answer in 15 s. Showing what it has now; try again if your change isn't there.";

/** Release flag: the Deploys view updates live while a release runs. */
const FOLLOW_RELEASE_FLAG = "b583fd0c9580";

/** How often the poll looks; each case below reads only when its own interval has passed. */
const REFRESH_MS = 2000;
/** While a deploy is asked for or running, re-read this often even with the stream up. */
const RELEASE_REFRESH_MS = 2000;
/** With real time on, polling runs only while the event stream is down, this often. */
const STREAM_DOWN_REFRESH_MS = 15_000;
const stores = new Map<string, Store>();
const EMPTY: ReadonlyArray<WorkItem> = [];
const EMPTY_META: ItemsMeta = parseItemsMeta(null);

const pathOf = (threadId: string) => `/fleet/workitems/${encodeURIComponent(threadId)}`;

function storeOf(threadId: string): Store {
  let store = stores.get(threadId);
  if (!store) {
    store = {
      items: EMPTY,
      meta: EMPTY_META,
      app: null,
      agent: null,
      loaded: false,
      listeners: new Set(),
      timer: null,
      stopLive: null,
      pending: 0,
      generation: 0,
      error: null,
      lastOkAt: null,
      version: 0,
      quiet: false,
      inFlight: null,
      queued: null,
      misses: 0,
      rev: null,
      reading: null,
      changing: null,
      lastReadAt: 0,
      etag: null,
      raw: null,
      full: new Set(),
      follow: false,
      alsoThreads: [],
    };
    stores.set(threadId, store);
  }
  return store;
}

function emit(store: Store) {
  store.version += 1;
  for (const listener of store.listeners) listener();
}

function failed(store: Store, error: string) {
  if (store.quiet) {
    // Every miss re-renders, so a second one in a row (or old data) can show the line.
    store.misses += 1;
    store.error = error;
    emit(store);
    return;
  }
  if (store.error === error) return;
  store.error = error;
  emit(store);
}

/**
 * Reads this chat's items. Polls, hub events and changes all join the read on its way instead of
 * stacking up reads that time out behind each other; a caller arriving while one is out gets one
 * more read after it, so it still sees an answer from after it asked. Changes-only reads go one at
 * a time: each builds on the one before.
 */
function load(threadId: string): Promise<void> {
  const store = storeOf(threadId);
  if (store.inFlight) {
    store.queued ??= store.inFlight.then(() => {
      store.queued = null;
      return load(threadId);
    });
    return store.queued;
  }
  const read = readOnce(threadId).finally(() => {
    store.inFlight = null;
  });
  store.inFlight = read;
  return read;
}

function readOnce(threadId: string): Promise<void> {
  const store = storeOf(threadId);
  store.lastReadAt = Date.now();
  const read = readFromHub(threadId).finally(() => {
    if (store.reading === read) store.reading = null;
  });
  store.reading = read;
  return read;
}

async function readFromHub(threadId: string): Promise<void> {
  const store = storeOf(threadId);
  const generation = store.generation;
  let response: Response | null = null;
  try {
    const beforeHello = !hubHelloSeen();
    // Lean, and only what changed since the read this tab holds. The base and its ETag are taken
    // together, so the answer only merges onto the read it was asked against.
    const base = store.raw;
    const sent = store.etag !== null && store.loaded ? store.etag : null;
    const since = base !== null ? sent : null;
    const path = pathOf(threadId) + pageReadQuery({ full: store.full, since });
    response = await fetch(path, {
      cache: "no-store",
      credentials: "same-origin",
      headers: sent !== null ? { "If-None-Match": sent } : {},
      signal: AbortSignal.timeout(store.quiet ? QUIET_READ_TIMEOUT_MS : 8000),
    });
    if (response.status === 304) {
      // What is shown is still what the hub has. A change sent meanwhile reads again.
      if (store.pending > 0 || generation !== store.generation) return;
      if (store.etag !== sent) return readWhole(threadId, store);
      store.rev = revOf(response) ?? store.rev;
      readWorked(store);
      if (noteHubRead(store.rev, beforeHello)) setTimeout(() => void load(threadId), 0);
      return;
    }
    if (!response.ok) return failed(store, readErrorOf(response));
    if (!response.headers.get("content-type")?.includes("application/json"))
      return failed(store, "bad answer");
    const answer = (await response.json()) as Record<string, unknown>;
    // A change went out while this read was on its way: its answer reads again.
    if (store.pending > 0 || generation !== store.generation) return;
    // Changes against a read this tab no longer holds (another read landed meanwhile) or that
    // don't fit it: read whole again.
    if (isDelta(answer) && (store.raw !== base || store.etag !== since))
      return readWhole(threadId, store);
    const body = isDelta(answer) ? mergeItemsDelta(base ?? {}, answer) : answer;
    if (body === null) return readWhole(threadId, store);
    store.raw = body;
    store.items = parseWorkItems(body);
    store.meta = parseItemsMeta(body);
    store.app = typeof body.app === "string" && body.app ? body.app : null;
    store.agent = typeof body.agent === "string" && body.agent ? body.agent : null;
    store.alsoThreads = otherThreads(threadId, body);
    store.rev = revOf(response);
    store.etag = response.headers.get("etag");
    readWorked(store);
    if (noteHubRead(store.rev, beforeHello)) setTimeout(() => void load(threadId), 0);
  } catch (error) {
    // Not on a hub, or it can't be reached: keep what we had, and say so (#94).
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    failed(
      store,
      response?.ok === true
        ? "bad answer"
        : store.quiet && timedOut
          ? "timed out"
          : readErrorOf(null),
    );
  }
}

/** The other chats a read's data comes from (see Store.alsoThreads). */
function otherThreads(threadId: string, body: Record<string, unknown>): string[] {
  const threads = new Set<string>();
  if (typeof body.threadId === "string" && body.threadId) threads.add(body.threadId);
  for (const handoff of Array.isArray(body.releaseHandoffs) ? body.releaseHandoffs : []) {
    const dev = (handoff as { devThread?: unknown } | null)?.devThread;
    if (typeof dev === "string" && dev) threads.add(dev);
  }
  threads.delete(threadId);
  return [...threads];
}

/** Forgets the read this tab holds, so the next read is whole, and starts it. */
function readWhole(threadId: string, store: Store): void {
  store.raw = null;
  store.etag = null;
  setTimeout(() => void load(threadId), 0);
}

/** A good read (new items or a 304): no error, and when. */
function readWorked(store: Store) {
  store.loaded = true;
  store.error = null;
  store.misses = 0;
  store.lastOkAt = Date.now();
  emit(store);
}

/** #94: how the last read of this chat's items went. */
export function workItemsStatus(threadId: string): HubReadStatus {
  const store = storeOf(threadId);
  return {
    loaded: store.loaded,
    error: store.error,
    lastOkAt: store.lastOkAt,
    ...(store.quiet ? { misses: store.misses } : {}),
  };
}

/** Test hook: quiet refresh on or off for one chat's store (the view sets it from the flag). */
export function setQuietRefresh(threadId: string, quiet: boolean) {
  storeOf(threadId).quiet = quiet;
}

/** Test hook: the follow-release flag on or off for one chat's store (the view sets it from the flag). */
export function setFollowRelease(threadId: string, follow: boolean) {
  storeOf(threadId).follow = follow;
}

/** #94: Retry after a failed read. */
export const retryWorkItems = (threadId: string): Promise<void> => load(threadId);

/**
 * A burst of hub events, with real time on. Only a change to this chat (or a reconnect, or a
 * machine's state) reads again, and not when the read on its way, or this tab's own change, already
 * carries it.
 */
async function followBurst(threadId: string, burst: HubBurst): Promise<void> {
  const store = storeOf(threadId);
  const before = store.changing ?? store.reading;
  if (before !== null) await before.catch(() => undefined);
  const touched =
    burstTouchesChat(burst, threadId, store.app, store.rev) ||
    (store.follow &&
      store.alsoThreads.some((other) => burstTouchesChat(burst, other, null, store.rev)));
  if (touched) await load(threadId);
}

function poll(threadId: string) {
  if (document.visibilityState !== "visible") return;
  const store = storeOf(threadId);
  const since = Date.now() - store.lastReadAt;
  // A release in flight is followed closely even with the stream up (a hub restart mid
  // release can drop its events); an unchanged list answers 304.
  if (store.follow && openDeploy(store.meta.deploys) !== null) {
    // One at a time: a slow read isn't stacked with another behind it.
    if (since >= RELEASE_REFRESH_MS && store.inFlight === null) void load(threadId);
    return;
  }
  // The event stream carries every change; polling only stands in while it is down.
  if (hubStreamOpen()) return;
  if (since < STREAM_DOWN_REFRESH_MS) return;
  void load(threadId);
}

function subscribe(threadId: string, listener: () => void) {
  const store = storeOf(threadId);
  store.listeners.add(listener);
  if (store.timer === null) {
    void load(threadId);
    store.timer = setInterval(() => poll(threadId), REFRESH_MS);
    store.stopLive = onHubBurst((events) => {
      void followBurst(threadId, burstOf(events));
    });
  }
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0 && store.timer !== null) {
      clearInterval(store.timer);
      store.timer = null;
      store.stopLive?.();
      store.stopLive = null;
    }
  };
}

/**
 * An item opened here comes whole from now on (at most WHOLE_ITEMS_MAX; the longest-open one goes
 * lean again). A finished item read lean (its history left out) reads once more, so its card shows
 * the history. False when it still came lean (the read failed): it is dropped from the whole
 * ones, so asking again retries.
 */
export async function openWholeItem(threadId: string, itemId: string): Promise<boolean> {
  const store = storeOf(threadId);
  const lean = () => (store.items.find((entry) => entry.id === itemId)?.hiddenComments ?? 0) > 0;
  store.full.delete(itemId);
  store.full.add(itemId);
  while (store.full.size > WHOLE_ITEMS_MAX) store.full.delete(store.full.values().next().value!);
  if (!lean()) return true;
  await load(threadId);
  if (!lean()) return true;
  store.full.delete(itemId);
  return false;
}

/**
 * The card's item comes whole while it's open (with the flag on). `failed` while its history
 * couldn't be loaded; `retry` asks again.
 */
export function useWholeItem(
  threadId: string,
  item: Pick<WorkItem, "id" | "hiddenComments">,
): { readonly failed: boolean; readonly retry: () => void } {
  const lean = (item.hiddenComments ?? 0) > 0;
  // The item whose history last failed to load (state, so the card re-renders to say so).
  const [failedId, setFailedId] = useState<string | null>(null);
  const ask = () =>
    void openWholeItem(threadId, item.id).then((ok) =>
      setFailedId((current) => (ok ? (current === item.id ? null : current) : item.id)),
    );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening a finished item loads the history the lean list left out
  useEffect(() => {
    if (!lean) return;
    void openWholeItem(threadId, item.id).then((ok) =>
      setFailedId((current) => (ok ? (current === item.id ? null : current) : item.id)),
    );
  }, [threadId, item.id, lean]);
  return {
    failed: failedId === item.id && lean,
    retry: () => {
      setFailedId(null);
      ask();
    },
  };
}

/** Test hook: follow one chat's items as a view would; returns the unsubscribe. */
export const watchWorkItems = (threadId: string, listener: () => void): (() => void) =>
  subscribe(threadId, listener);

/** Reads the hub now (not the last refresh, which a hidden tab doesn't run). */
export async function freshWorkItems(
  threadId: string,
): Promise<{ readonly items: ReadonlyArray<WorkItem>; readonly meta: ItemsMeta }> {
  await load(threadId);
  const store = storeOf(threadId);
  return { items: store.items, meta: store.meta };
}

export function useWorkItems(threadId: string): {
  readonly items: ReadonlyArray<WorkItem>;
  readonly loaded: boolean;
  readonly app: string | null;
  readonly agent: string | null;
  readonly meta: ItemsMeta;
  readonly error: string | null;
  readonly lastOkAt: number | null;
  /** Failed reads in a row; only with quiet refresh on. */
  readonly misses?: number;
} {
  // The store lives outside React, so the view hands it the flag before it subscribes.
  storeOf(threadId).quiet = useReleaseFlag(QUIET_REFRESH_FLAG);
  storeOf(threadId).follow = useReleaseFlag(FOLLOW_RELEASE_FLAG);
  useSyncExternalStore(
    (listener) => subscribe(threadId, listener),
    () => storeOf(threadId).version,
    () => 0,
  );
  const store = storeOf(threadId);
  return {
    items: store.items,
    error: store.error,
    lastOkAt: store.lastOkAt,
    ...(store.quiet ? { misses: store.misses } : {}),
    loaded: store.loaded,
    app: storeOf(threadId).app,
    agent: storeOf(threadId).agent,
    meta: storeOf(threadId).meta,
  };
}

/**
 * One change on the hub (see fleet/hub/workItems.mjs for the ops); refreshes after, and tells the
 * other views (Needs you, the phone's Now, counts) to re-read. A status change shows in this tab
 * before the hub answers: the caller can close its picker straight after calling this.
 */
export async function changeWorkItems(
  threadId: string,
  body: Record<string, unknown>,
): Promise<{
  readonly item: { readonly id: string; readonly number: number } | null;
  /** A deploy request's message for the agent, for windows that tell it themselves. */
  readonly message: string | null;
}> {
  const store = storeOf(threadId);
  const before = store.items;
  const guess = optimisticItems(before, body, new Date().toISOString());
  store.generation += 1;
  store.pending += 1;
  if (guess !== null) {
    store.items = guess;
    emit(store);
  }
  const done = changeAndRead(threadId, body, store, before, guess);
  store.changing = done;
  try {
    return await done;
  } finally {
    if (store.changing === done) store.changing = null;
  }
}

async function changeAndRead(
  threadId: string,
  body: Record<string, unknown>,
  store: Store,
  before: ReadonlyArray<WorkItem>,
  guess: ReadonlyArray<WorkItem> | null,
): Promise<{
  readonly item: { readonly id: string; readonly number: number } | null;
  readonly message: string | null;
}> {
  let answer: { error?: string; item?: { id: string; number: number }; message?: string | null };
  // #94: a change the hub never answers is given up after 15 s, so its buttons never stay grey.
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), WRITE_TIMEOUT_MS);
  try {
    answer = await postHub<typeof answer>(
      pathOf(threadId),
      { by: "Rigo", ...body },
      { signal: timeout.signal },
    );
  } catch (caught) {
    const error = timeout.signal.aborted ? new Error(WRITE_TIMEOUT_MESSAGE) : caught;
    // Refused or unreachable: put back what the hub still has (unless a later change moved on).
    if (guess !== null && store.items === guess) {
      store.items = before;
      emit(store);
    }
    void load(threadId);
    throw error;
  } finally {
    clearTimeout(timer);
    store.pending -= 1;
  }
  await load(threadId);
  signalHubChange();
  return { item: answer.item ?? null, message: answer.message ?? null };
}

/**
 * Fleet fork: whether a chat's Work Items have loaded and are empty (no items, no Agent
 * asks, no deploys), read live; null threadId reads nothing (off the hub, a draft).
 */
export function useChatItemsEmpty(threadId: string | null): {
  readonly loaded: boolean;
  readonly empty: boolean;
} {
  // Only the state is the snapshot, so the chat page re-renders when it changes, not on every
  // read of the hub.
  const state = useSyncExternalStore(
    (listener) => (threadId === null ? () => undefined : subscribe(threadId, listener)),
    () => (threadId === null ? "off" : itemsState(storeOf(threadId))),
    () => "off",
  );
  return { loaded: state === "empty" || state === "some", empty: state === "empty" };
}

function itemsState(store: Store): "loading" | "empty" | "some" {
  if (!store.loaded) return "loading";
  return store.items.length === 0 &&
    store.meta.asks === null &&
    store.meta.deploys.length === 0 &&
    store.meta.batches.length === 0
    ? "empty"
    : "some";
}
