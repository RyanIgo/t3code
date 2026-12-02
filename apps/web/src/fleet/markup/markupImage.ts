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
}

const images = new Map<string, MarkupImage>();
const listeners = new Set<() => void>();
let nextKey = 1;
let reviewThread: ScopedThreadRef | null = null;

function emit() {
  for (const listener of listeners) listener();
}

/** Opens `src` in the thread's Markup surface on the right, replacing any picture there. */
export function openMarkup(threadRef: ScopedThreadRef, image: { src: string; name: string }): void {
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
