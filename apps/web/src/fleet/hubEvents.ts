/**
 * Fleet fork (#7): one live connection per tab to the hub's `/fleet/events`. A notes save
 * (`desknotes`) or a chat changing state (`status`, behind its flag) re-reads every live view.
 * Polling in each view stays the fallback; off the hub the stream is retried slowly.
 */
import flagsFile from "../../../../release-flags.json";

/** The release flag for chat status events (release-flags.json). */
const REALTIME_STATUS_FLAG = "857efddba353";

/**
 * The topics that re-read the views. Not a hook (one stream per tab), so the flag is read here:
 * only the hub's owners get its events, so the Me stage counts as on (as useReleaseFlag would).
 */
export function changeTopics(
  stage: unknown,
  devBuild: boolean,
): ReadonlyArray<"desknotes" | "status"> {
  const statusOn = stage === "everyone" || stage === "me" || (devBuild && stage === "dev");
  return statusOn ? ["desknotes", "status"] : ["desknotes"];
}
const CHANGE_TOPICS = changeTopics(
  (flagsFile.flags as Record<string, { readonly stage?: string } | undefined>)[REALTIME_STATUS_FLAG]
    ?.stage,
  import.meta.env.DEV,
);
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
