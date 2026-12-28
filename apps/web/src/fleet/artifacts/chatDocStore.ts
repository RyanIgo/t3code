import { useSyncExternalStore } from "react";

import type { ChatDoc } from "./chatArtifacts.logic";
import { markRead, parseDocSeen, type DocSeen } from "./chatDoc.logic";

/**
 * The chat's doc panel: which chat has it open beside it and on which tab, and what Rigo
 * has read of each doc on this device (so the button and tabs know what changed).
 */

const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const opened = new Map<string, string>();

/** The tab shown beside this chat; null while its panel is closed. */
export const useDocPanelTab = (threadId: string): string | null =>
  useSyncExternalStore(
    subscribe,
    () => opened.get(threadId) ?? null,
    () => null,
  );

export function showDocPanel(threadId: string, tab: string | null): void {
  if (tab === null) opened.delete(threadId);
  else opened.set(threadId, tab);
  emit();
}

const seenKey = (docId: string) => `t3.fleet.docSeen.${docId}`;
const seenCache = new Map<string, DocSeen | null>();

function readSeen(docId: string): DocSeen | null {
  if (!seenCache.has(docId)) {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(seenKey(docId));
    } catch {
      raw = null;
    }
    seenCache.set(docId, parseDocSeen(raw));
  }
  return seenCache.get(docId) ?? null;
}

export const useDocSeen = (docId: string | null): DocSeen | null =>
  useSyncExternalStore(
    subscribe,
    () => (docId ? readSeen(docId) : null),
    () => null,
  );

/** Marks a tab of the doc read now; nothing changes when it already was. */
export function readDocTab(doc: ChatDoc, key: string): void {
  const before = readSeen(doc.id);
  const after = markRead(doc, before, key);
  if (before && JSON.stringify(before) === JSON.stringify(after)) return;
  seenCache.set(doc.id, after);
  try {
    window.localStorage.setItem(seenKey(doc.id), JSON.stringify(after));
  } catch {
    // Storage full or off: the dots last for this visit only.
  }
  emit();
}
