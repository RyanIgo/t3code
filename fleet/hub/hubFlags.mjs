// Release flags for the hub's own logic (release batches). The hub reads
// release-flags.json once at start: a preview hub runs every flag on; the live hub turns one on
// once a release batch moved it to "me" or "everyone". HUB_FLAG_<id>=on|off overrides (tests).

/** The hub's flags by what they gate, each with its release-flags.json id. */
export const HUB_FLAG_IDS = {
  // The one waiting-on-you list: stale and duplicate entries off, a repo and group on each entry.
  needsClean: "4d28f037c2a8",
  // Entry rules: a question or approval carries its choices, recommendation and what it changes.
  entryRules: "cf51b40d6e20",
  // Each Needs you entry's history, and Rigo's Feedback on it (respond, could be better, fix).
  entryHistory: "84ca802419d4",
};

/** Whether flag `id` is on for this hub. */
export function hubFlagOn(id, { environment, flags, override } = {}) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return true;
  const stage = flags?.flags?.[id]?.stage;
  return stage === "everyone" || stage === "me";
}

/** Every hub flag by key, on or off, for `environment` and the release-flags.json `flags`. */
export function hubFlags({ environment, flags, env = {} } = {}) {
  return Object.fromEntries(
    Object.entries(HUB_FLAG_IDS).map(([key, id]) => [
      key,
      hubFlagOn(id, { environment, flags, override: env[`HUB_FLAG_${id}`] }),
    ]),
  );
}
