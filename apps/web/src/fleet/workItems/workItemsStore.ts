import { useSyncExternalStore } from "react";

import { parseItemsMeta, parseWorkItems, type ItemsMeta, type WorkItem } from "./workItems";

/**
 * Fleet fork: each chat's Work Items, read from the hub and shared by every component showing
 * them. Refreshes every few seconds while the tab is visible (agents change them too) and right
 * after every change made here.
 */
interface Store {
  items: ReadonlyArray<WorkItem>;
  meta: ItemsMeta;
  /** The repo page's app this chat belongs to, as the hub knows it. */
  app: string | null;
  loaded: boolean;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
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
      loaded: false,
      listeners: new Set(),
      timer: null,
    };
    stores.set(threadId, store);
  }
  return store;
}

async function load(threadId: string): Promise<void> {
  const store = storeOf(threadId);
  try {
    const response = await fetch(pathOf(threadId), {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
    const body = (await response.json()) as { app?: unknown };
    store.items = parseWorkItems(body);
    store.meta = parseItemsMeta(body);
    store.app = typeof body.app === "string" && body.app ? body.app : null;
    store.loaded = true;
    for (const listener of store.listeners) listener();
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
  }
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0 && store.timer !== null) {
      clearInterval(store.timer);
      store.timer = null;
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
    meta: storeOf(threadId).meta,
  };
}

/** One change on the hub (see fleet/hub/workItems.mjs for the ops); refreshes after. */
export async function changeWorkItems(
  threadId: string,
  body: Record<string, unknown>,
): Promise<{
  readonly item: { readonly id: string; readonly number: number } | null;
  /** A deploy request's message for the agent, for windows that tell it themselves. */
  readonly message: string | null;
}> {
  const response = await fetch(pathOf(threadId), {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ by: "Rigo", ...body }),
  });
  const answer = (await response.json().catch(() => ({}))) as {
    error?: string;
    item?: { id: string; number: number };
    message?: string | null;
  };
  if (!response.ok) throw new Error(answer.error ?? `The hub answered ${response.status}`);
  await load(threadId);
  return { item: answer.item ?? null, message: answer.message ?? null };
}
