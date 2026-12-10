import { describe, expect, it, vi } from "vite-plus/test";

import { SEEN_AFTER_MS, seenWatcher } from "./seenOnScreen";

describe("#87: the deployed notice counts as seen only when actually looked at", () => {
  const make = (pageVisible: boolean) => {
    vi.useFakeTimers();
    const onSeen = vi.fn();
    return { onSeen, watcher: seenWatcher({ onSeen, pageVisible }) };
  };

  it("drawn in a hidden tab, it never clears", () => {
    const { onSeen, watcher } = make(false);
    watcher.setOnScreen(true);
    vi.advanceTimersByTime(60_000);
    expect(onSeen).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("drawn but not yet a few seconds on screen, it stays", () => {
    const { onSeen, watcher } = make(true);
    watcher.setOnScreen(true);
    vi.advanceTimersByTime(SEEN_AFTER_MS - 1);
    expect(onSeen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSeen).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(onSeen).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it("scrolled off the list, it isn't seen", () => {
    const { onSeen, watcher } = make(true);
    vi.advanceTimersByTime(60_000);
    expect(onSeen).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("the tab hidden or the row scrolled away restarts the wait", () => {
    const { onSeen, watcher } = make(true);
    watcher.setOnScreen(true);
    vi.advanceTimersByTime(SEEN_AFTER_MS - 500);
    watcher.setPageVisible(false);
    vi.advanceTimersByTime(60_000);
    watcher.setPageVisible(true);
    vi.advanceTimersByTime(SEEN_AFTER_MS - 500);
    watcher.setOnScreen(false);
    vi.advanceTimersByTime(60_000);
    expect(onSeen).not.toHaveBeenCalled();
    watcher.setOnScreen(true);
    vi.advanceTimersByTime(SEEN_AFTER_MS);
    expect(onSeen).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it("a hidden tab brought forward counts once it's been visible long enough", () => {
    const { onSeen, watcher } = make(false);
    watcher.setOnScreen(true);
    watcher.setPageVisible(true);
    vi.advanceTimersByTime(SEEN_AFTER_MS);
    expect(onSeen).toHaveBeenCalledTimes(1);
  });

  it("taken off the page before the wait ends, it never fires", () => {
    const { onSeen, watcher } = make(true);
    watcher.setOnScreen(true);
    watcher.dispose();
    vi.advanceTimersByTime(60_000);
    expect(onSeen).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
