import { useHubOwner } from "./onHub";
import { flagOn, RELEASE_FLAGS } from "./releaseFlagStage";

export { FLAG_STAGES, flagOn, parseFlags, RELEASE_FLAGS } from "./releaseFlagStage";
export type { FlagStage, ReleaseFlag } from "./releaseFlagStage";

/**
 * Whether the release flag `name` is on here. Off the hub, only Everyone flags are on.
 * @public Kept between batches: the next flagged item gates on it.
 */
export function useReleaseFlag(name: string): boolean {
  const owner = useHubOwner();
  return flagOn(RELEASE_FLAGS.get(name)?.stage, { devBuild: import.meta.env.DEV, owner });
}
