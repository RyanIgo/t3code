import { isHostedStaticApp } from "../../hostedPairing";

/**
 * Fleet fork: the hub pushes "this changed" (`/fleet/events`) so the Board refetches within a
 * second instead of waiting for its poll. One connection per page; the polls stay as a fallback
 * while it is down. Changes that arrive while the tab is hidden are fetched when it shows again.
 */
export type HubTopic = "desknotes" | "sheets" | "desk";

const handlers = new Map<HubTopic, Set<() => void>>();
const pending = new Set<HubTopic>();
let source: EventSource | null = null;
let connected = false;

function fire(topic: HubTopic) {
  if (document.visibilityState !== "visible") {
    pending.add(topic);
    return;
  }
  for (const handler of handlers.get(topic) ?? []) handler();
}

function onVisible() {
  if (document.visibilityState !== "visible") return;
  for (const topic of pending) {
    pending.delete(topic);
    fire(topic);
  }
}

function open() {
  if (source || typeof EventSource === "undefined" || !isHostedStaticApp()) return;
  source = new EventSource("/fleet/events");
  // "hello" comes on every (re)connect: refetch everything, since changes may have been missed.
  source.addEventListener("hello", () => {
    connected = true;
    for (const topic of handlers.keys()) fire(topic);
  });
  for (const topic of ["desknotes", "sheets", "desk"] as const) {
    source.addEventListener(topic, () => fire(topic));
  }
  source.addEventListener("error", () => {
    connected = false;
  });
  document.addEventListener("visibilitychange", onVisible);
}

function close() {
  source?.close();
  source = null;
  connected = false;
  document.removeEventListener("visibilitychange", onVisible);
}

/** Runs `handler` whenever the hub says `topic` changed. Returns the unsubscribe. */
export function onHubChange(topic: HubTopic, handler: () => void): () => void {
  const set = handlers.get(topic) ?? new Set();
  set.add(handler);
  handlers.set(topic, set);
  open();
  return () => {
    set.delete(handler);
    if (set.size === 0) handlers.delete(topic);
    if (handlers.size === 0) close();
  };
}

/** Whether pushes are arriving; the polls skip their turn while they are. */
export const hubPushConnected = () => connected;
