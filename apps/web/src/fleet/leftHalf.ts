const FRAME_STYLE_ID = "t3-left-half";

/**
 * Fleet screens are built for the left half of the window (the right half is the side panel).
 * The hub's own pages in a frame (How it works, Accountability) center a 900px column; hold it
 * to the frame's left edge instead. Added from here so it works whichever hub serves the page.
 */
export function holdFrameLeft(doc: Document | null): void {
  if (!doc?.head || doc.getElementById(FRAME_STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = FRAME_STYLE_ID;
  style.textContent = "main { margin-left: 0; margin-right: auto; }";
  doc.head.append(style);
}
