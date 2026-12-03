import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ClipboardEvent } from "react";

import { captureBrowser, openMarkup, pendingMarkup } from "../markup/markupImage";
import { uploadPicture } from "../markup/markupOutput";

/** Pictures pasted into a box: uploads them to the hub, returns their ids. */
export async function picturesFrom(event: ClipboardEvent): Promise<ReadonlyArray<string>> {
  const files = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
  if (files.length === 0) return [];
  event.preventDefault();
  return Promise.all(files.map((file) => uploadPicture(file)));
}

/** A picture of the chat's browser, uploaded; null when no browser is showing. */
export async function screenshotBrowser(threadRef: ScopedThreadRef): Promise<string | null> {
  const shot = await captureBrowser(threadRef);
  if (!shot) return null;
  try {
    const blob = await (await fetch(shot.src)).blob();
    return await uploadPicture(new File([blob], `${shot.name}.png`, { type: "image/png" }));
  } finally {
    URL.revokeObjectURL(shot.src);
  }
}

/** Opens a picture of the browser in Mark up; false when no browser is showing. */
export async function markUpBrowser(threadRef: ScopedThreadRef): Promise<boolean> {
  const shot = await captureBrowser(threadRef);
  if (!shot) return false;
  openMarkup(threadRef, shot);
  return true;
}

/** The unsent markup, uploaded and marked as sent, or null when there is none. */
export async function takePendingMarkup(
  threadRef: ScopedThreadRef,
): Promise<{ readonly id: string; readonly note: string } | null> {
  const markup = pendingMarkup(threadRef);
  if (!markup) return null;
  const id = await uploadPicture(await markup.flatten());
  const note = markup.note().trim();
  markup.done();
  return { id, note };
}
