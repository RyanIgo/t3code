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
