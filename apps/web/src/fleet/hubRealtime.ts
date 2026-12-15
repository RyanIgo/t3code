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

/**
 * Fewer calls to the hub: the stream's first hello re-reads nothing that was already read
 * at its notes version, Work Items reads send their ETag, and live screens don't re-read on
 * revisit or focus while the stream is up.
 */
const FEWER_CALLS_FLAG = "07bb6bd00737";
let fewerForced: boolean | null = null;

/** Test hook: on or off regardless of the flag's stage; null goes back to the flag. */
export function forceHubFewerCalls(on: boolean | null): void {
  fewerForced = on;
}

export function hubFewerCallsOn(): boolean {
  if (fewerForced !== null) return fewerForced;
  return flagOn(RELEASE_FLAGS.get(FEWER_CALLS_FLAG)?.stage, {
    devBuild: import.meta.env.DEV,
    owner,
  });
}

/**
 * Work Items saves move kilobytes: the list comes lean (finished items without their
 * history, loaded when an item is opened), re-reads ask only for what changed since the last
 * one, and the hub status check doesn't poll while the event stream is up.
 */
const SMALL_SAVES_FLAG = "e726e2500674";
let smallForced: boolean | null = null;

/** Test hook: on or off regardless of the flag's stage; null goes back to the flag. */
export function forceHubSmallSaves(on: boolean | null): void {
  smallForced = on;
}

export function hubSmallSavesOn(): boolean {
  if (smallForced !== null) return smallForced;
  return flagOn(RELEASE_FLAGS.get(SMALL_SAVES_FLAG)?.stage, {
    devBuild: import.meta.env.DEV,
    owner,
  });
}
