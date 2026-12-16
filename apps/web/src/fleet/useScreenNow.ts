import { useNowMinute } from "~/hooks/useNowMinute";

/** Fleet fork: "now" for a screen's "5 min ago" labels; it moves on each minute. */
export function useScreenNow(): Date {
  return new Date(useNowMinute());
}
