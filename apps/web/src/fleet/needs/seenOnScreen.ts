import { type RefObject, useEffect, useEffectEvent } from "react";

/** #87: how long a notice must stay on screen, in a visible page, before it counts as seen. */
export const SEEN_AFTER_MS = 3_000;

export interface SeenWatcher {
  /** The page became visible or hidden (document.visibilityState). */
  readonly setPageVisible: (visible: boolean) => void;
  /** The element came onto or went off the screen (IntersectionObserver). */
  readonly setOnScreen: (onScreen: boolean) => void;
  readonly dispose: () => void;
}

/**
 * #87: calls `onSeen` once, after the page has been visible and the element on screen together
 * for `delayMs` without a break. A hidden tab or a scroll away restarts the wait.
 */
export function seenWatcher(options: {
  readonly onSeen: () => void;
  readonly delayMs?: number;
  readonly pageVisible: boolean;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}): SeenWatcher {
  const delayMs = options.delayMs ?? SEEN_AFTER_MS;
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer =
    options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let pageVisible = options.pageVisible;
  let onScreen = false;
  let timer: unknown = null;
  let done = false;
  const update = () => {
    if (done) return;
    if (pageVisible && onScreen) {
      if (timer !== null) return;
      timer = setTimer(() => {
        timer = null;
        if (done) return;
        done = true;
        options.onSeen();
      }, delayMs);
    } else if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };
  return {
    setPageVisible: (visible) => {
      pageVisible = visible;
      update();
    },
    setOnScreen: (value) => {
      onScreen = value;
      update();
    },
    dispose: () => {
      done = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}

/**
 * #87: runs `onSeen` once the element in `ref` has been on screen in a visible page for a few
 * seconds; `enabled` false (or a key change) starts over. `onSeen` is read when it fires.
 */
export function useSeenOnScreen(
  ref: RefObject<Element | null>,
  enabled: boolean,
  key: string | undefined,
  onSeen: () => void,
): void {
  const seen = useEffectEvent(onSeen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the page's visibility and the element's place on screen (a DOM listener, an IntersectionObserver and a timer) while mounted
  useEffect(() => {
    const element = ref.current;
    if (!enabled || element === null || typeof document === "undefined") return;
    const watcher = seenWatcher({
      onSeen: () => seen(),
      pageVisible: document.visibilityState === "visible",
    });
    const onVisibility = () => watcher.setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === "undefined") watcher.setOnScreen(true);
    else {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1);
          if (entry) watcher.setOnScreen(entry.isIntersecting && entry.intersectionRatio >= 0.5);
        },
        { threshold: [0, 0.5, 1] },
      );
      observer.observe(element);
    }
    return () => {
      watcher.dispose();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // `key` restarts the wait for a different notice in the same row.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- see above
  }, [ref, enabled, key]);
}
