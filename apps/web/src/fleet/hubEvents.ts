/**
 * Fleet fork (#7): one live connection per tab to the hub's `/fleet/events`. Its `desknotes`
 * event (every notes save, which holds all Work Items) re-reads every items, needs, Now and count
 * view. Polling in each view stays the fallback; off the hub the stream is retried slowly.
 */

/** Topics that mean the hub's notes (items, needs, repo pages) changed. */
const CHANGE_TOPICS = ["desknotes"] as const;
/** A burst of saves (one tap often writes twice) is one refresh. */
const SETTLE_MS = 150;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

const listeners = new Set<() => void>();
let source: EventSource | null = null;
let retryMs = RETRY_MIN_MS;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;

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

function close() {
  source?.close();
  source = null;
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
}

function open() {
  if (source !== null || retryTimer !== null || typeof EventSource === "undefined") return;
  const stream = new EventSource("/fleet/events", { withCredentials: true });
  source = stream;
  stream.addEventListener("hello", () => {
    // (Re)connected: whatever changed while it was down is read now.
    retryMs = RETRY_MIN_MS;
    signalHubChange();
  });
  for (const topic of CHANGE_TOPICS) stream.addEventListener(topic, signalHubChange);
  stream.addEventListener("error", () => {
    // The browser retries on its own while the stream is CONNECTING; a CLOSED stream (off the
    // hub, or an answer that isn't a stream) is retried here, more slowly each time.
    if (stream.readyState !== EventSource.CLOSED || source !== stream) return;
    source = null;
    if (listeners.size === 0) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (listeners.size > 0) open();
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
    if (listeners.size === 0) close();
  };
}
