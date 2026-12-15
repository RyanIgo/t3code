/**
 * Fleet fork (#7): one live connection per tab to the hub's `/fleet/events`. A notes save
 * (`desknotes`) or a chat changing state (`status`) re-reads every live view.
 * Polling in each view stays the fallback; off the hub the stream is retried slowly.
 */

import { versionOf } from "./hubKeys";
import { hubFewerCallsOn } from "./hubRealtime";

/** The topics that re-read the views. */
const CHANGE_TOPICS = ["desknotes", "status", "changes"] as const;

/** One event from the stream, for the shared cache (hubQueryClient) to turn into stale keys. */
export type HubStreamEvent =
  | { readonly topic: "hello" }
  | { readonly topic: "desknotes" | "status" | "changes"; readonly data: unknown };

/** A burst of saves (one tap often writes twice) is one refresh. */
const SETTLE_MS = 150;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

const listeners = new Set<() => void>();
const eventListeners = new Set<(event: HubStreamEvent) => void>();
const burstListeners = new Set<(events: readonly HubStreamEvent[]) => void>();
const wanted = () => listeners.size > 0 || eventListeners.size > 0 || burstListeners.size > 0;
/** The events of the burst being folded, handed over together when it settles. */
let burst: HubStreamEvent[] = [];
let burstTimer: ReturnType<typeof setTimeout> | null = null;
let source: EventSource | null = null;
let retryMs = RETRY_MIN_MS;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * The hub's beat interval (its hello's `beatMs`, server.mjs BEAT_MS), learnt once per page; null
 * until the hub shows it beats. Silence for two beats and a margin means the stream is dead.
 */
let beatMs: number | null = null;
const DEFAULT_BEAT_MS = 25_000;
const silentMs = (beat: number): number => beat * 2 + 10_000;
let silentTimer: ReturnType<typeof setTimeout> | null = null;
/** Whether this page has had a hello yet, the version it named, and the reads before it. */
let helloSeen = false;
let firstHelloVersion: number | null = null;
let lowestReadBeforeHello: number | null = null;

/**
 * Whether the page's first hello (at notes version `version`) can skip re-reading: every
 * read that landed before it was at that version or later. Reads still on their way check
 * themselves when they land (noteHubRead).
 */
function firstHelloCurrent(version: number | null, lowestRead: number | null): boolean {
  return version !== null && (lowestRead === null || lowestRead >= version);
}

/** Whether the stream has said hello on this page; a read notes it when it starts. */
export const hubHelloSeen = (): boolean => helloSeen;

/**
 * A read landed at notes version `rev`. True only for a read started before the first hello and
 * older than it (a save in between never reached this tab): the caller reads once more. That
 * read starts after the hello, so a hub whose version went backwards can't loop it.
 */
export function noteHubRead(rev: number | null, startedBeforeHello: boolean): boolean {
  if (rev === null) return false;
  if (!helloSeen) {
    lowestReadBeforeHello =
      lowestReadBeforeHello === null ? rev : Math.min(lowestReadBeforeHello, rev);
    return false;
  }
  return startedBeforeHello && firstHelloVersion !== null && rev < firstHelloVersion;
}

/** Test hook: back to a page that has had no hello (and no stream). */
export function resetHubHello(): void {
  close();
  beatMs = null;
  helloSeen = false;
  firstHelloVersion = null;
  lowestReadBeforeHello = null;
}

function fire() {
  settleTimer = null;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // One view's refresh failing must not stop the others.
    }
  }
}

/** Runs every listener once, after a short pause that folds a burst into one refresh. */
export function signalHubChange(): void {
  if (settleTimer !== null) return;
  settleTimer = setTimeout(fire, SETTLE_MS);
}

function settleBurst() {
  burstTimer = null;
  const events = burst;
  burst = [];
  for (const listener of burstListeners) {
    try {
      listener(events);
    } catch {
      // As in fire(): one reader failing must not stop the others.
    }
  }
}

function deliver(event: HubStreamEvent) {
  if (burstListeners.size > 0) {
    burst.push(event);
    burstTimer ??= setTimeout(settleBurst, SETTLE_MS);
  }
  for (const listener of eventListeners) {
    try {
      listener(event);
    } catch {
      // As in fire(): one reader failing must not stop the others.
    }
  }
}

const readData = (event: Event): unknown => {
  try {
    return JSON.parse(String((event as MessageEvent).data));
  } catch {
    return null;
  }
};

/** Whether the stream is connected now; polling runs while it is not. */
export function hubStreamOpen(): boolean {
  return (
    source !== null && typeof EventSource !== "undefined" && source.readyState === EventSource.OPEN
  );
}

function close() {
  source?.close();
  source = null;
  if (silentTimer !== null) clearTimeout(silentTimer);
  silentTimer = null;
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
}

function open() {
  if (source !== null || retryTimer !== null || typeof EventSource === "undefined") return;
  const stream = new EventSource("/fleet/events", { withCredentials: true });
  source = stream;
  // A sleeping laptop or a dropped network path can leave the stream OPEN with nothing arriving,
  // while polling waits for it. Once the hub has shown it beats (on this page, any stream),
  // silence means reconnect (which re-reads, as any reconnect does). Armed from the hello on, so
  // a stream that dies before its first beat is caught too. A hub that doesn't beat never is.
  const heard = () => {
    if (beatMs === null || !hubFewerCallsOn() || source !== stream) return;
    if (silentTimer !== null) clearTimeout(silentTimer);
    silentTimer = setTimeout(() => {
      silentTimer = null;
      if (source !== stream) return;
      close();
      if (wanted()) open();
    }, silentMs(beatMs));
  };
  stream.addEventListener("beat", () => {
    beatMs ??= DEFAULT_BEAT_MS;
    heard();
  });
  stream.addEventListener("hello", (event) => {
    const hello = readData(event);
    const beat = (hello as { beatMs?: unknown } | null)?.beatMs;
    if (typeof beat === "number" && beat > 0) beatMs = beat;
    heard();
    // (Re)connected: whatever changed while it was down is read now.
    retryMs = RETRY_MIN_MS;
    const first = !helloSeen;
    helloSeen = true;
    if (first && hubFewerCallsOn()) {
      // The first connect follows the page's own first reads; re-read only if one is older.
      firstHelloVersion = versionOf(hello);
      if (firstHelloCurrent(firstHelloVersion, lowestReadBeforeHello)) return;
    }
    signalHubChange();
    deliver({ topic: "hello" });
  });
  for (const topic of CHANGE_TOPICS) {
    stream.addEventListener(topic, (event) => {
      heard();
      signalHubChange();
      deliver({ topic, data: readData(event) });
    });
  }
  stream.addEventListener("error", () => {
    // The browser retries on its own while the stream is CONNECTING; a CLOSED stream (off the
    // hub, or an answer that isn't a stream) is retried here, more slowly each time.
    if (stream.readyState !== EventSource.CLOSED || source !== stream) return;
    source = null;
    if (!wanted()) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (wanted()) open();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  });
}

/** Calls `listener` whenever the hub's items may have changed; returns the unsubscribe. */
export function onHubChange(listener: () => void): () => void {
  listeners.add(listener);
  open();
  return () => {
    listeners.delete(listener);
    if (!wanted()) close();
  };
}

/** Calls `listener` with each event from the stream; returns the unsubscribe. */
export function onHubEvent(listener: (event: HubStreamEvent) => void): () => void {
  eventListeners.add(listener);
  open();
  return () => {
    eventListeners.delete(listener);
    if (!wanted()) close();
  };
}

/**
 * Calls `listener` with each burst of stream events (folded over the same short pause),
 * so a save's `desknotes`, `changes` and `status` events are read together; returns the
 * unsubscribe.
 */
export function onHubBurst(listener: (events: readonly HubStreamEvent[]) => void): () => void {
  burstListeners.add(listener);
  open();
  return () => {
    burstListeners.delete(listener);
    if (burstListeners.size === 0 && burstTimer !== null) {
      clearTimeout(burstTimer);
      burstTimer = null;
      burst = [];
    }
    if (!wanted()) close();
  };
}
