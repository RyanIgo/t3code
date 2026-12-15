import { useReleaseFlag } from "./releaseFlags";

const LEFT_HALF_FLAG = "5f18f8f3072b";

/**
 * Fleet screens are built for the left half of the window (the right half is the
 * side panel), so wide panes hold their content to the left edge instead of
 * centering it in empty space.
 */
export function useLeftHalf(): boolean {
  return useReleaseFlag(LEFT_HALF_FLAG);
}

/** The same rule for the hub's framed pages and Scheduled tasks, which came after the first release. */
const LEFT_HALF_MORE_FLAG = "75e5d9b3ce58";

export function useLeftHalfMore(): boolean {
  return useReleaseFlag(LEFT_HALF_MORE_FLAG);
}

const FRAME_STYLE_ID = "t3-left-half";

/**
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
