import { describe, expect, it } from "vite-plus/test";

import { clipboardImages } from "./PhoneNewTicket";

const item = (kind: string, type: string, file: File | null) =>
  ({ kind, type, getAsFile: () => file }) as unknown as DataTransferItem;

describe("pasting pictures into a new ticket (#41)", () => {
  it("takes the pictures from a paste and leaves text alone", () => {
    const shot = new File(["x"], "shot.png", { type: "image/png" });
    const items = [item("string", "text/plain", null), item("file", "image/png", shot)];
    expect(clipboardImages({ items } as unknown as DataTransfer)).toEqual([shot]);
  });

  it("gives nothing for a text-only paste, a non-picture file, or no clipboard", () => {
    const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });
    const items = [item("string", "text/plain", null), item("file", "application/pdf", pdf)];
    expect(clipboardImages({ items } as unknown as DataTransfer)).toEqual([]);
    expect(clipboardImages(null)).toEqual([]);
  });
});
