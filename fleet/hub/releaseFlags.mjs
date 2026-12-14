// #88: the hub's release flags (release-flags.json). Without the file every flag reads as off, so
// a missing or unreadable file is logged as a warning instead of passing quietly.
import * as NodeFS from "node:fs";

/** The first readable release-flags.json of `places` (URLs or paths), or null with a warning. */
export function loadReleaseFlags(
  places,
  { log, read = (where) => NodeFS.readFileSync(where, "utf8") },
) {
  const tried = [];
  for (const where of places)
    try {
      return JSON.parse(read(where));
    } catch (error) {
      tried.push({ where: String(where), error: error?.code ?? String(error) });
    }
  log("WARNING: release-flags.json not found or unreadable; every release flag is off", { tried });
  return null;
}
