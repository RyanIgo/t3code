import { useReleaseFlag } from "../releaseFlags";

/**
 * Fleet fork: with this flag on, the computer's Home and repo pages drop Steer (the
 * column's mic, Home's Steer box and "/" key, the repo's Steer button) and the repo page's
 * For your review line and Next step bar.
 */
export const STEER_OFF_FLAG = "41101edc7821";

export function useSteerOff(): boolean {
  return useReleaseFlag(STEER_OFF_FLAG);
}
