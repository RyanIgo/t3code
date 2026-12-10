import { useSyncExternalStore } from "react";

import { onHubChange, signalHubChange } from "../hubEvents";
import {
  optimisticItems,
  parseItemsMeta,
  parseWorkItems,
  type ItemsMeta,
  type WorkItem,
} from "./workItems";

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
}

const REFRESH_MS = 4000;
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
    };
    stores.set(threadId, store);
  }
  return store;
}

function emit(store: Store) {
  for (const listener of store.listeners) listener();
}

async function load(threadId: string): Promise<void> {
  const store = storeOf(threadId);
  const generation = store.generation;
  try {
    const response = await fetch(pathOf(threadId), {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
    const body = (await response.json()) as { app?: unknown; agent?: unknown };
    // A change went out while this read was on its way: its answer reads again.
    if (store.pending > 0 || generation !== store.generation) return;
    store.items = parseWorkItems(body);
    store.meta = parseItemsMeta(body);
    store.app = typeof body.app === "string" && body.app ? body.app : null;
    store.agent = typeof body.agent === "string" && body.agent ? body.agent : null;
    store.loaded = true;
    emit(store);
  } catch {
    // Not on a hub, or it can't be reached: keep what we had.
  }
}

function subscribe(threadId: string, listener: () => void) {
  const store = storeOf(threadId);
  store.listeners.add(listener);
  if (store.timer === null) {
    void load(threadId);
    store.timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(threadId);
    }, REFRESH_MS);
    store.stopLive = onHubChange(() => void load(threadId));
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
} {
  const items = useSyncExternalStore(
    (listener) => subscribe(threadId, listener),
    () => storeOf(threadId).items,
    () => EMPTY,
  );
  return {
    items,
    loaded: storeOf(threadId).loaded,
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
  let answer: { error?: string; item?: { id: string; number: number }; message?: string | null };
  try {
    const response = await fetch(pathOf(threadId), {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ by: "Rigo", ...body }),
    });
    answer = (await response.json().catch(() => ({}))) as typeof answer;
    if (!response.ok) throw new Error(answer.error ?? `The hub answered ${response.status}`);
  } catch (error) {
    // Refused or unreachable: put back what the hub still has (unless a later change moved on).
    if (guess !== null && store.items === guess) {
      store.items = before;
      emit(store);
    }
    void load(threadId);
    throw error;
  } finally {
    store.pending -= 1;
  }
  await load(threadId);
  signalHubChange();
  return { item: answer.item ?? null, message: answer.message ?? null };
}
