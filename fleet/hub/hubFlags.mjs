// Release flags for the hub's own logic (release batches). The hub reads
// release-flags.json once at start: a preview hub runs every flag on; the live hub turns one on
// once a release batch moved it to "me" or "everyone". HUB_FLAG_<id>=on|off overrides (tests).

/** The hub's flags by what they gate, each with its release-flags.json id. */
export const HUB_FLAG_IDS = {
  // Each Needs you entry's history, and Rigo's Feedback on it (respond, could be better, fix).
  entryHistory: "84ca802419d4",
  // A smaller data file: old Work Items snapshots kept 1 hour, not 2 days; nightly backups are
  // compacted copies taken in a child process, fewer kept when the disk is low.
  smallerDataFile: "62a611c263e0",
  // The event stream's hello names the notes version, so a screen that just read skips
  // re-reading everything when the stream first connects.
  fewerCalls: "07bb6bd00737",
};

/**
 * Whether flag `id` is on for this hub.
 * @param {string} id
 * @param {{ environment?: string, flags?: any, override?: string }} [options]
 */
export function hubFlagOn(id, { environment, flags, override } = {}) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return true;
  const stage = flags?.flags?.[id]?.stage;
  return stage === "everyone" || stage === "me";
}

/**
 * Every hub flag by key, on or off, for `environment` and the release-flags.json `flags`.
 * @param {{ environment?: string, flags?: any, env?: Record<string, string | undefined> }} [options]
 */
export function hubFlags({ environment, flags, env = {} } = {}) {
  return Object.fromEntries(
    Object.entries(HUB_FLAG_IDS).map(([key, id]) => [
      key,
      hubFlagOn(id, { environment, flags, override: env[`HUB_FLAG_${id}`] }),
    ]),
  );
}
