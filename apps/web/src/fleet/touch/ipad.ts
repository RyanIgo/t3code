import { useEffect } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";

import { useReleaseFlag } from "../releaseFlags";

/** Fleet fork: the iPad fixes, behind this release flag. */
export const IPAD_FLAG = "fd7528d7ef20";

const TOUCH_QUERY = "(pointer: coarse)";
/** Portrait on an iPad (834 to 1032 wide): wider than the phone layout, narrower than landscape. */
const PORTRAIT_TOUCH_QUERY = "(pointer: coarse) and (min-width: 768px) and (max-width: 1099px)";

/**
 * A tablet: touch, with a screen at least 700 points on its short side. Split View narrows the
 * window to a phone's width but leaves `screen` at the iPad's own size, so a review that needs
 * "a computer" can still be done there: the iPad's browser opens the preview.
 */
export function isTabletScreen(
  screen: { readonly width: number; readonly height: number },
  coarse: boolean,
): boolean {
  return coarse && Math.min(screen.width, screen.height) >= 700;
}

/** This device is a tablet (an iPad, whatever its window's width), with the iPad fixes on. */
export function useTablet(): boolean {
  const on = useReleaseFlag(IPAD_FLAG);
  const coarse = useMediaQuery(TOUCH_QUERY);
  return on && typeof window !== "undefined" && isTabletScreen(window.screen, coarse);
}

/** A touch screen (a finger, not a mouse), with the iPad fixes on. */
export function useTouchScreen(): boolean {
  const on = useReleaseFlag(IPAD_FLAG);
  return useMediaQuery(TOUCH_QUERY) && on;
}

/** An iPad in portrait: the side list slides over the page instead of squeezing it. */
export function usePortraitTouch(): boolean {
  const on = useReleaseFlag(IPAD_FLAG);
  return useMediaQuery(PORTRAIT_TOUCH_QUERY) && on;
}

/**
 * Marks the page for the `ipad:` style variant (index.css): finger-sized controls and no
 * hover-only parts on a touch screen, only while the flag is on.
 */
export function useIpadRoot(): void {
  const on = useReleaseFlag(IPAD_FLAG);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the `ipad:` variant reads an attribute on <html>, outside React
  useEffect(() => {
    const root = document.documentElement;
    if (on) root.dataset.ipad = "";
    else delete root.dataset.ipad;
  }, [on]);
}
