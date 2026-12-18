import { useMediaQuery } from "~/hooks/useMediaQuery";

import { useReleaseFlag } from "../releaseFlags";

/** The phone review's release flag (its Work Item's id). */
export const PHONE_FIXES_FLAG = "5a01015ef183";

/** The phone review's fixes are on, and this is a phone (the sidebar's own width). */
export function usePhoneFixes(): boolean {
  const on = useReleaseFlag(PHONE_FIXES_FLAG);
  const phone = useMediaQuery("(max-width: 767px)");
  return on && phone;
}
