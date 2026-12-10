// The apps' production health pages. Test cards may not point at production (#82), so the hub
// reads these hosts; the hub's data/live-apps.json adds or overrides entries.

/** Production health pages by repo. The hub's data/live-apps.json adds or overrides these. */
export const DEFAULT_LIVE_APPS = {
  "cfevans/cfe-drawings": "https://precon.cfevans.com/healthz",
};
