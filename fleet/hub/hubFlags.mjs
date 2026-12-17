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
  // marks waiting on Rigo make an item his ("Waiting on you") on every screen.
  oneStatus: "38a264c971a0",
  // A chat no machine reports is named by its Work Item (the phone fixes).
  phoneFixes: "84b0fde3a377",
  // A ticket goes back to its agent once what it waited on Rigo for is answered.
  ticketSettles: "4abcd79b80d9",
  // Deploy next: a press while a deploy runs queues, and a release is done once the hub is live.
  deployNext: "7d8fb1a9be75",
  // The Me list keeps up with the chats: steps on an ask, "Already answered", what was settled in
  // a chat closes its entry.
  askSettles: "c4d4c7ec8059",
  // The hub's memory: merges keep hashes, not old copies; a warning and a clean restart before the
  // heap fills.
  hubMemory: "a7f5b24db0bb",
  // An auditor's finding counts under its audited chat's repo, so the repos add up to Me.
  findingRepo: "103fa181370f",
  // A repo's Work Items move to its new chat: preview, move, undo, and the old chat read-only.
  itemsMove: "25243564ff5e",
  // Test cards without an exact screen or a check are refused. Its own flag, not its item's: it
  // goes on only once every machine has the desk.mjs that checks cards.
  cardRules: "aa01bc03123c_rules",
};

/** Flags everyone has, still sent: desk tools on machines not updated yet read them. */
export const SHIPPED_FLAGS = { nextRelease: true };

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
  return {
    ...SHIPPED_FLAGS,
    ...Object.fromEntries(
      Object.entries(HUB_FLAG_IDS).map(([key, id]) => [
        key,
        hubFlagOn(id, { environment, flags, override: env[`HUB_FLAG_${id}`] }),
      ]),
    ),
  };
}
