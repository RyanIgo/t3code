import { flagOn, RELEASE_FLAGS } from "./releaseFlagStage";

/**
 * Fleet fork: whether hub screens follow each save's `changes` event (only the chat and
 * screens it touches re-read) instead of re-reading everything on every save. Read outside React
 * by the shared cache and the Work Items store; the owner comes from the release-flag hook.
 */
const HUB_REALTIME_FLAG = "b0763925e9f4";

let owner = false;
let forced: boolean | null = null;

/** Called by useHubOwner, so the Me stage knows the viewer without a hook here. */
export function noteHubOwner(next: boolean): void {
  owner = next;
}

/** Test hook: on or off regardless of the flag's stage; null goes back to the flag. */
export function forceHubRealtime(on: boolean | null): void {
  forced = on;
}

export function hubRealtimeOn(): boolean {
  if (forced !== null) return forced;
  return flagOn(RELEASE_FLAGS.get(HUB_REALTIME_FLAG)?.stage, {
    devBuild: import.meta.env.DEV,
    owner,
  });
}
