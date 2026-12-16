import { useNowMinute } from "~/hooks/useNowMinute";

import { PHONE_FIXES_FLAG } from "./phoneFixes";
import { useReleaseFlag } from "./releaseFlags";

/**
 * The minute clock's reading as a time. It is UTC but says no zone ("2026-12-16T12:53"), so a bare
 * parse takes it as local time: five hours ahead in New York, and "just now" reads "5 h ago".
 */
export const minuteToDate = (minute: string, utc = true): Date =>
  new Date(utc ? `${minute}:00.000Z` : minute);

/** Fleet fork: "now" for a screen's "5 min ago" labels; it moves on each minute. */
export function useScreenNow(): Date {
  const utc = useReleaseFlag(PHONE_FIXES_FLAG);
  return minuteToDate(useNowMinute(), utc);
}
