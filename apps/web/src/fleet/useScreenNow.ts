import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";

import { TRUE_TIMES_FLAG } from "./chatTimes";
import { useReleaseFlag } from "./releaseFlags";

/**
 * Fleet fork: "now" for a screen's "5 min ago" labels. With release flag cd745301b865 it
 * moves on each minute; without it, it stays the time the screen opened (the old behaviour, which
 * left a page open for an hour saying "just now").
 */
export function useScreenNow(): Date {
  const ticking = useReleaseFlag(TRUE_TIMES_FLAG);
  const minute = useNowMinute();
  const [opened] = useState(() => new Date());
  return ticking ? new Date(minute) : opened;
}
