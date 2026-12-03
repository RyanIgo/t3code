import type { ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useSyncExternalStore } from "react";

import { useRightPanelStore } from "../../rightPanelStore";

/** The picture being marked up in a thread's Markup surface. Kept in memory only. */
export interface MarkupImage {
  readonly src: string;
  readonly name: string;
  /** Changes every time a picture is opened, so the editor starts clean. */
  readonly key: number;
  /** Captured for a Page line: the editor offers "Add to comment" on that line. */
  readonly commentLine?: string;
}

const images = new Map<string, MarkupImage>();
const listeners = new Set<() => void>();
let nextKey = 1;
let reviewThread: ScopedThreadRef | null = null;

function emit() {
  for (const listener of listeners) listener();
}

/** Opens `src` in the thread's Markup surface on the right, replacing any picture there. */
export function openMarkup(
  threadRef: ScopedThreadRef,
  image: { src: string; name: string; commentLine?: string },
): void {
  const key = scopedThreadKey(threadRef);
  const previous = images.get(key);
  if (previous?.src.startsWith("blob:") && previous.src !== image.src) {
    URL.revokeObjectURL(previous.src);
  }
  images.set(key, { ...image, key: nextKey++ });
  emit();
  useRightPanelStore.getState().open(threadRef, "markup");
}

export function useMarkupImage(threadRef: ScopedThreadRef): MarkupImage | null {
  const key = scopedThreadKey(threadRef);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => images.get(key) ?? null,
  );
}

/** The Review tab's chat, so image viewers without a thread can open the Markup surface. */
export function setMarkupReviewThread(threadRef: ScopedThreadRef | null): void {
  reviewThread = threadRef;
}

export function markupReviewThread(): ScopedThreadRef | null {
  return reviewThread;
}

/** The browser beside each chat (its toolbar registers it), so a Page line can capture it. */
interface BrowserFrame {
  readonly canvas: () => HTMLCanvasElement | null;
  readonly title: string;
}
const browsers = new Map<string, BrowserFrame>();

export function registerBrowserFrame(threadRef: ScopedThreadRef, frame: BrowserFrame): () => void {
  const key = scopedThreadKey(threadRef);
  browsers.set(key, frame);
  return () => {
    if (browsers.get(key) === frame) browsers.delete(key);
  };
}

const markupFileName = (title: string) =>
  title
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "browser";

/** A picture of the chat's browser as it is now, or null when no browser is showing. */
export function captureBrowser(
  threadRef: ScopedThreadRef,
): Promise<{ src: string; name: string } | null> {
  const frame = browsers.get(scopedThreadKey(threadRef));
  const canvas = frame?.canvas();
  if (!frame || !canvas || canvas.width === 0) return Promise.resolve(null);
  return new Promise((resolve) =>
    canvas.toBlob((blob) => {
      resolve(blob ? { src: URL.createObjectURL(blob), name: markupFileName(frame.title) } : null);
    }, "image/png"),
  );
}

/**
 * A markup open in a thread's Markup surface that hasn't been sent anywhere yet, so a box that
 * sends feedback can offer to take it along instead of leaving it behind.
 */
export interface PendingMarkup {
  readonly flatten: () => Promise<File>;
  readonly note: () => string;
  /** Marks it as sent and closes the Markup surface. */
  readonly done: () => void;
}
const pending = new Map<string, PendingMarkup>();

export function registerPendingMarkup(
  threadRef: ScopedThreadRef,
  entry: PendingMarkup,
): () => void {
  const key = scopedThreadKey(threadRef);
  pending.set(key, entry);
  return () => {
    if (pending.get(key) === entry) pending.delete(key);
  };
}

export function pendingMarkup(threadRef: ScopedThreadRef): PendingMarkup | null {
  return pending.get(scopedThreadKey(threadRef)) ?? null;
}

/** Where Mark up's "Add to …" sends the picture: the selected work item, or the one being created. */
export interface MarkupTarget {
  readonly label: string;
  readonly deliver: (file: File, note: string) => Promise<void>;
}
const targets = new Map<string, MarkupTarget>();
const targetListeners = new Set<() => void>();

export function setMarkupTarget(threadId: string, target: MarkupTarget | null): () => void {
  if (target) targets.set(threadId, target);
  else targets.delete(threadId);
  for (const listener of targetListeners) listener();
  return () => {
    if (target && targets.get(threadId) !== target) return;
    targets.delete(threadId);
    for (const listener of targetListeners) listener();
  };
}

export function useMarkupTarget(threadId: string): MarkupTarget | null {
  return useSyncExternalStore(
    (listener) => {
      targetListeners.add(listener);
      return () => targetListeners.delete(listener);
    },
    () => targets.get(threadId) ?? null,
    () => null,
  );
}
