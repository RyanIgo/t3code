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
  // POST /fleet/work/:thread, a chat's role and card fields as one small action each.
  workActions: "e66deffec568",
  // The notes store switch (HUB_STORE=sqlite|shadow|pg, shadow by default), the change feed,
  // ETag/304 on per-screen reads, the "changes" event, store check/export and the nightly export.
  pgStore: "30faba38eb71",
  // GET /fleet/work/:thread, a chat's own work entry, so agents don't read the whole notes.
  workReads: "120382a451b8",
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
