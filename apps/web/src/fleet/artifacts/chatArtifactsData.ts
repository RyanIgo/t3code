import { useSyncExternalStore } from "react";

import { createHubResource } from "../hubResource";
import { postHub } from "../hubPost";
import { changeWorkItems } from "../workItems/workItemsStore";
import {
  EMPTY_ARTIFACTS,
  parseChatArtifacts,
  parseMyNotes,
  type ArtifactGroup,
  type ChatArtifacts,
  type MyNote,
  type NoteStatus,
} from "./chatArtifacts.logic";

const lists = new Map<string, ReturnType<typeof createHubResource<ChatArtifacts>>>();
const listOf = (threadId: string) => {
  let resource = lists.get(threadId);
  if (!resource) {
    resource = createHubResource(
      `/fleet/chat-artifacts?thread=${encodeURIComponent(threadId)}`,
      parseChatArtifacts,
      EMPTY_ARTIFACTS,
      60_000,
      { live: true },
    );
    lists.set(threadId, resource);
  }
  return resource;
};

/** A chat's charter sets and pages, with their statuses; re-read when the hub changes. */
export const useChatArtifacts = (threadId: string): ChatArtifacts => listOf(threadId).useValue();

/** Sets a charter's or page's status (Reviewed only from Rigo's signed-in page). */
export async function setArtifactStatus(
  threadId: string,
  target:
    | { readonly charter: number }
    | { readonly artifact: string; readonly group: ArtifactGroup },
  status: string,
): Promise<void> {
  await postHub("/fleet/chat-artifacts", { thread: threadId, ...target, status });
  await listOf(threadId).refresh();
}

interface NotesState {
  readonly notes: ReadonlyArray<MyNote>;
  /** The hub said no: not signed in, so the pop-up offers sign-in. */
  readonly refused: boolean;
}

const NO_NOTES: NotesState = { notes: [], refused: false };

/**
 * Rigo's notes per chat, read with his session cookie only (the hub refuses everyone else). Kept
 * out of the shared hub cache on purpose, so they never sit beside what other views read.
 */
const notesStores = new Map<
  string,
  { state: NotesState; readonly listeners: Set<() => void>; loading: boolean }
>();
const notesStoreOf = (threadId: string) => {
  let store = notesStores.get(threadId);
  if (!store) {
    store = { state: NO_NOTES, listeners: new Set(), loading: false };
    notesStores.set(threadId, store);
  }
  return store;
};

/** Reads a chat's notes again (after a save, a sign-in, or opening the pop-up). */
export async function reloadMyNotes(threadId: string): Promise<void> {
  const store = notesStoreOf(threadId);
  const response = await fetch(`/fleet/my-notes?thread=${encodeURIComponent(threadId)}`, {
    credentials: "same-origin",
    cache: "no-store",
  }).catch(() => null);
  if (!response) return;
  if (response.status === 403) store.state = { notes: [], refused: true };
  else if (response.ok)
    store.state = { notes: parseMyNotes(await response.json()), refused: false };
  else return;
  for (const listener of store.listeners) listener();
}

function subscribeMyNotes(threadId: string, listener: () => void): () => void {
  const store = notesStoreOf(threadId);
  store.listeners.add(listener);
  if (!store.loading) {
    store.loading = true;
    void reloadMyNotes(threadId);
  }
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0) store.loading = false;
  };
}

const notesNow = (threadId: string) => notesStoreOf(threadId).state;

export function useMyNotes(threadId: string, signedIn: boolean): NotesState {
  const state = useSyncExternalStore(
    (listener) => subscribeMyNotes(threadId, listener),
    () => notesNow(threadId),
    () => notesNow(threadId),
  );
  return signedIn ? state : { notes: [], refused: true };
}

export async function saveMyNote(note: {
  readonly id?: string;
  readonly thread?: string;
  readonly title?: string;
  readonly text?: string;
  readonly images?: ReadonlyArray<string>;
  readonly status?: NoteStatus;
}): Promise<MyNote> {
  const answer = await postHub<{ note: unknown }>("/fleet/my-notes", note);
  const [saved] = parseMyNotes({ notes: [answer.note] });
  if (!saved) throw new Error("The hub didn't send the note back.");
  return saved;
}

export async function deleteMyNote(id: string): Promise<void> {
  const response = await fetch(`/fleet/my-notes?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!response.ok) throw new Error(`The hub answered ${response.status}`);
}

const asBase64 = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the picture."));
    reader.readAsDataURL(file);
  });

/** Stores one screenshot for a note; answers its id. */
export async function uploadNoteImage(file: Blob): Promise<string> {
  const answer = await postHub<{ id: string }>("/fleet/my-notes/images", {
    data: await asBase64(file),
  });
  return answer.id;
}

export const noteImageUrl = (id: string) => `/fleet/my-notes/images/${encodeURIComponent(id)}`;

/** "+ New" Charter or Feature write-up: a Work Item in this chat for its agent to write it. */
export async function askForArtifact(
  threadId: string,
  kind: "charter" | "writeup",
  name: string,
): Promise<number | null> {
  const title = kind === "charter" ? `Charter: ${name}` : `Write-up: ${name}`;
  const details =
    kind === "charter"
      ? "Rigo asked for a charter from the chat's Artifacts (+ New). Draft it with items charter, with its plan, schedule and definitions; it shows under Long term."
      : "Rigo asked for a feature write-up from the chat's Artifacts (+ New): a page to agree on the feature set before it's built. Publish it from this chat; it shows under Short term.";
  const { item } = await changeWorkItems(threadId, {
    op: "create",
    type: "feature",
    title,
    details,
  });
  return item?.number ?? null;
}
