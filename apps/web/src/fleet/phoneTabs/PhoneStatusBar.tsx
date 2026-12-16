import { useOnHub } from "../onHub";
import { PHONE_FIXES_FLAG } from "../phoneFixes";
import { useReleaseFlag } from "../releaseFlags";

/**
 * Fleet fork: a strip of the page's own color along the top edge. iOS 26 blurs and fades whatever
 * sits just below the status bar, scrolled or not, unless a fixed, opaque element is at that edge.
 * In the home-screen app the page starts below the status bar (its top inset is 0), so the strip
 * keeps a height of its own: the empty 12px above the header's text and buttons.
 */
export function PhoneStatusBar() {
  const on = useReleaseFlag(PHONE_FIXES_FLAG);
  if (!useOnHub() || !on) return null;
  return (
    <div
      aria-hidden
      data-phone-status-bar
      className="fixed inset-x-0 top-0 z-20 h-[calc(env(safe-area-inset-top)+0.75rem)] bg-background md:hidden"
    />
  );
}
