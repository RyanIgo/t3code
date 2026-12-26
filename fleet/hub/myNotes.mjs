// Rigo's notes (text and screenshots): only his own signed-in hub session reads them, never a chat
// (a chat's thread header or token is refused even with his cookie). They stay out of the notes
// document, so never reach Work Items, briefs, the connector, history or the auditor: their own
// file (rigo-notes.json) and pictures folder beside rigo-auth.json.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { IMAGE_MIME, sniffImage } from "./pageImages.mjs";

export const NOTES_FILE = "rigo-notes.json";
export const NOTES_IMAGE_DIR = "rigo-notes-images";
export const MAX_NOTE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_NOTE_TEXT = 20_000;
export const MAX_NOTE_IMAGES = 12;
export const MAX_NOTES = 1000;
export const NOTE_STATUSES = ["active", "archived"];
export const NOTE_IMAGE_ID = /^[a-f0-9]{24}\.(?:png|jpg|gif|webp)$/;
const NOTE_ID = /^[a-f0-9]{12}$/;

export const NOT_RIGO =
  "Only Rigo's own signed-in hub page can read or change his notes; agents and chats never can.";

/**
 * Why a request may not touch the notes, or null. Only his live session counts, and only when it
 * isn't a chat's request (`sender`: x-t3-thread; `token`: x-t3-chat-token).
 */
export function notesAccessError({ passwordSet, signedIn, sender, token }) {
  if (sender || token) return NOT_RIGO;
  if (!passwordSet || !signedIn) return NOT_RIGO;
  return null;
}

const clean = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");

/** Adds or edits one note in place; answers { note } or { error }. */
export function saveNote(
  store,
  body,
  { at, newId = () => NodeCrypto.randomBytes(6).toString("hex") },
) {
  store.notes ??= {};
  const id = typeof body?.id === "string" && NOTE_ID.test(body.id) ? body.id : null;
  const existing = id ? store.notes[id] : null;
  if (id && !existing) return { error: "No such note." };
  if (!existing && Object.keys(store.notes).length >= MAX_NOTES)
    return { error: `Up to ${MAX_NOTES} notes; archive or delete some first.` };
  const thread = existing?.thread ?? clean(body?.thread, 200);
  if (!thread) return { error: "Name the chat (thread)." };
  const status = body?.status ?? existing?.status ?? "active";
  if (!NOTE_STATUSES.includes(status)) return { error: "Status is active or archived." };
  const images = Array.isArray(body?.images)
    ? body.images.filter((image) => typeof image === "string" && NOTE_IMAGE_ID.test(image))
    : (existing?.images ?? []);
  if (images.length > MAX_NOTE_IMAGES)
    return { error: `Up to ${MAX_NOTE_IMAGES} screenshots in one note.` };
  const note = {
    id: existing?.id ?? newId(),
    thread,
    title: "title" in (body ?? {}) ? clean(body.title, 200).trim() : (existing?.title ?? ""),
    text: "text" in (body ?? {}) ? clean(body.text, MAX_NOTE_TEXT) : (existing?.text ?? ""),
    images: [...new Set(images)],
    status,
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
  };
  store.notes[note.id] = note;
  return { note };
}

/** Removes a note; answers the pictures no other note still shows (to delete), or null. */
export function deleteNote(store, id) {
  const note = store.notes?.[id];
  if (!note) return null;
  delete store.notes[id];
  const kept = new Set(Object.values(store.notes).flatMap((other) => other.images ?? []));
  return (note.images ?? []).filter((image) => !kept.has(image));
}

/** A chat's notes, newest first (all chats when `thread` is null). */
export const notesOf = (store, thread) =>
  Object.values(store.notes ?? {})
    .filter((note) => thread === null || note.thread === thread)
    .toSorted((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

/** The notes file and pictures folder under the hub's data folder. */
export function openNotesStore(dataRoot) {
  const file = NodePath.join(dataRoot, NOTES_FILE);
  const imageDir = NodePath.join(dataRoot, NOTES_IMAGE_DIR);
  let store;
  try {
    store = JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    store = { notes: {} };
  }
  let queue = Promise.resolve();
  return {
    read: () => store,
    /** One change at a time; saved before it answers. */
    change(edit) {
      const run = queue.then(async () => {
        const next = structuredClone(store);
        const result = edit(next);
        if (result?.error) return result;
        await NodeFSP.mkdir(dataRoot, { recursive: true, mode: 0o700 });
        const temp = `${file}.${process.pid}.tmp`;
        await NodeFSP.writeFile(temp, JSON.stringify(next), { mode: 0o600 });
        await NodeFSP.rename(temp, file);
        store = next;
        return result;
      });
      queue = run.catch(() => {});
      return run;
    },
    /** Stores a picture by its content; answers { id } or { error }. */
    async addImage(bytes) {
      if (bytes.length === 0 || bytes.length > MAX_NOTE_IMAGE_BYTES)
        return { error: "Screenshots can be up to 5 MB." };
      const kind = sniffImage(bytes);
      if (!kind) return { error: "PNG, JPEG, GIF or WebP only." };
      const id = `${NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${kind.ext}`;
      await NodeFSP.mkdir(imageDir, { recursive: true, mode: 0o700 });
      await NodeFSP.writeFile(NodePath.join(imageDir, id), bytes, { mode: 0o600 });
      return { id };
    },
    async removeImage(id) {
      if (NOTE_IMAGE_ID.test(id)) await NodeFSP.rm(NodePath.join(imageDir, id), { force: true });
    },
    async readImage(id) {
      if (!NOTE_IMAGE_ID.test(id)) return null;
      const bytes = await NodeFSP.readFile(NodePath.join(imageDir, id)).catch(() => null);
      return bytes ? { bytes, mime: IMAGE_MIME[id.split(".").pop()] } : null;
    },
  };
}
