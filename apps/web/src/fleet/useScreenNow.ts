import { useNowMinute } from "~/hooks/useNowMinute";

/**
 * The minute clock's reading as a time. It is UTC but says no zone ("2026-12-16T12:53"), so a bare
 * parse takes it as local time: five hours ahead in New York, and "just now" reads "5 h ago".
 */
export const minuteToDate = (minute: string): Date => new Date(`${minute}:00.000Z`);

/** Fleet fork: "now" for a screen's "5 min ago" labels; it moves on each minute. */
export function useScreenNow(): Date {
  return minuteToDate(useNowMinute());
}
