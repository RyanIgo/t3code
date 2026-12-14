// Release flags for the hub's own logic (release batches, deploys, question ids). The hub reads
// release-flags.json once at start: a preview hub runs every flag on; the live hub turns one on
// once a release batch moved it to "me" or "everyone". HUB_FLAG_<id>=on|off overrides (tests).

/** The hub's flags by what they gate, each with its release-flags.json id. */
export const HUB_FLAG_IDS = {
  // Deploy with nothing waiting takes only passed, unreleased items; withdrawing a batch ends
  // the Deploy press still bound to it.
  deployPassedOnly: "affad1b6f500",
  // A release cut ships each item at the stage Rigo approved (dev, me or everyone).
  stagedCut: "8777bf564368",
  // Question ids: commands name the shortest unique prefix; an ambiguous one lists its matches.
  questionIds: "875bb08accf5",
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
