import { ChatAttachmentId, type ScopedThreadRef } from "@t3tools/contracts";

import { useComposerDraftStore } from "../../composerDraftStore";
import { randomUUID } from "../../lib/utils";
import { markupPageLine } from "./markupShapes";

/** Flattens the canvas into a file; PNG unless that is too big for the hub's 8 MB image limit. */
export async function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const encode = (type: string, quality?: number) =>
    new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode"))), type, quality),
    );
  let blob = await encode("image/png");
  if (blob.size > 7_000_000) blob = await encode("image/jpeg", 0.85);
  const ext = blob.type === "image/png" ? "png" : "jpg";
  return new File([blob], `${name}.${ext}`, { type: blob.type });
}

/** Copies the picture as a PNG, ready to paste into Teams, an email or a document. */
export async function copyMarkup(canvas: HTMLCanvasElement): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("This browser can't copy pictures");
  }
  // Passing the promise keeps the click's permission while the picture encodes (Safari needs it).
  // One frame first, so text just typed is painted before the picture is taken.
  const png = new Promise((resolve) => requestAnimationFrame(resolve)).then(
    () =>
      new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode"))), "image/png"),
      ),
  );
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/** Attaches the marked-up picture to the chat's next message. */
export function sendMarkupToChat(threadRef: ScopedThreadRef, file: File): boolean {
  return useComposerDraftStore.getState().addImage(threadRef, {
    type: "image",
    id: ChatAttachmentId.make(
      `markup-${randomUUID()
        .replace(/[^a-z0-9]/gi, "")
        .slice(0, 16)}`,
    ),
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: URL.createObjectURL(file),
    file,
  });
}

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("read"));
    reader.readAsDataURL(file);
  });
}

/** Saves the picture with its note as a comment on one Page line; the agent is told as for a Page edit. */
export async function addMarkupToComment(
  threadId: string,
  file: File,
  note: string,
  line: string,
): Promise<void> {
  const id = await uploadPicture(file);
  const text = `${note.trim()}\n![markup](img:${id})`.trim();
  const saved = await fetch(`/fleet/workpages/${encodeURIComponent(threadId)}/comments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // "capture": the hub picks the type captures start as (COMMENT_TYPES, fleet/hub/workPage.mjs).
    body: JSON.stringify({ op: "new", anchor: line, text, type: "capture", by: "Rigo" }),
  });
  if (!saved.ok) throw new Error(`Saving the comment failed (${saved.status})`);
  window.postMessage({ type: "t3-fleet:page-edited", threadId }, window.location.origin);
}

export async function uploadPicture(file: File): Promise<string> {
  const upload = await fetch("/fleet/workpages/images", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: file.name, data: await base64Of(file) }),
  });
  if (!upload.ok) throw new Error(`Image upload failed (${upload.status})`);
  const { id } = (await upload.json()) as { id?: unknown };
  if (typeof id !== "string") throw new Error("Image upload gave no id");
  return id;
}

/** Adds the picture with its note under Feedback on the chat's Page; the agent is told as for any Page edit. */
export async function addMarkupToPage(threadId: string, file: File, note: string): Promise<void> {
  const id = await uploadPicture(file);
  const added = await fetch(`/fleet/workpages/${encodeURIComponent(threadId)}/ops`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op: "add", section: "Feedback", text: markupPageLine(note, id) }),
  });
  if (!added.ok) throw new Error(`Adding to the Page failed (${added.status})`);
  window.postMessage({ type: "t3-fleet:page-edited", threadId }, window.location.origin);
}
