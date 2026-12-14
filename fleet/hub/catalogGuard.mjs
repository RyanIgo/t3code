// Guards for the shared machine logins in the connection catalog: an old copy on a device never
// puts back expired logins over working ones, and Needs you warns a week before they expire.
// Tokens are `<base64url claims>.<signature>`; only the claims' iat/exp (epoch ms) are read, and
// nothing here logs or returns a token.

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long before a shared login expires its Needs you entry shows. */
export const EXPIRY_WARNING_MS = 7 * DAY_MS;
/** The Needs you entries this file raises carry this thread id; they belong to no chat. */
export const LOGIN_EXPIRY_THREAD = "hub-logins";

function claims(entry) {
  const token = entry?.credential?.token ?? entry?.credential?.accessToken;
  if (typeof token !== "string") return {};
  try {
    return JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")) ?? {};
  } catch {
    return {};
  }
}
const expired = (entry, now) => {
  const { exp } = claims(entry);
  return Number.isFinite(exp) && exp <= now;
};
// Issued later than the other entry's login (renewing logins refresh their expiry hourly, so
// expiry alone can't tell old from new).
const newer = (a, b) => (claims(a).iat ?? 0) > (claims(b).iat ?? 0);

const parse = (text) => {
  try {
    return typeof text === "string" && text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

/**
 * Returns the incoming catalog text with stale logins swapped for the hub's working ones, and
 * the connection ids it kept. The hub's entry is kept when (a) the incoming login has expired
 * and the hub's was issued later, or (b) the incoming login is device-bound (DPoP) and the hub's
 * is a working shared (bearer) login. Anything else goes through unchanged.
 */
export function keepWorkingLogins(incomingText, currentText, now = Date.now()) {
  const incoming = parse(incomingText);
  const current = parse(currentText);
  if (!Array.isArray(incoming?.credentials) || !Array.isArray(current?.credentials)) {
    return { text: incomingText, kept: [] };
  }
  const hub = new Map(current.credentials.map((c) => [c.connectionId, c]));
  const kept = [];
  incoming.credentials = incoming.credentials.map((entry) => {
    const theirs = hub.get(entry.connectionId);
    const staleCopy = theirs && expired(entry, now) && newer(theirs, entry);
    // A device-bound (DPoP) login only works on the device that paired it; a working shared
    // (bearer) login on the hub is never swapped for one.
    const deviceBoundOverShared =
      theirs &&
      theirs.credential?._tag === "BearerConnectionCredential" &&
      entry.credential?._tag === "DpopConnectionCredential" &&
      !expired(theirs, now);
    if (staleCopy || deviceBoundOverShared) {
      kept.push(entry.connectionId);
      return theirs;
    }
    return entry;
  });
  return kept.length ? { text: JSON.stringify(incoming), kept } : { text: incomingText, kept };
}

/** A machine's name for Rigo: its profile's label, else the host in its connection id. */
function machineName(catalog, connectionId) {
  const profile = (catalog.profiles ?? []).find((entry) => entry?.connectionId === connectionId);
  if (typeof profile?.label === "string" && profile.label) return profile.label;
  const host = String(connectionId).match(/https?:\/\/([^.:/]+)/);
  return host ? host[1] : String(connectionId);
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The Needs you entry for shared (bearer) machine logins that expire within a week or already
 * have: one entry, naming the machines, from the week before the earliest expiry until those
 * logins are replaced. Device-bound (DPoP) logins renew themselves and are left out.
 */
export function loginExpiryNeeds(catalogText, now = Date.now()) {
  const catalog = parse(catalogText);
  if (!Array.isArray(catalog?.credentials)) return [];
  const due = catalog.credentials
    .filter((entry) => entry?.credential?._tag === "BearerConnectionCredential")
    .map((entry) => ({ entry, exp: claims(entry).exp }))
    .filter(({ exp }) => Number.isFinite(exp) && exp - EXPIRY_WARNING_MS <= now)
    .sort((a, b) => a.exp - b.exp);
  if (due.length === 0) return [];
  const first = due[0].exp;
  const names = [...new Set(due.map(({ entry }) => machineName(catalog, entry.connectionId)))];
  const gone = first <= now;
  return [
    {
      id: `${LOGIN_EXPIRY_THREAD}:expiry-${day(first)}`,
      threadId: LOGIN_EXPIRY_THREAD,
      loginExpiry: day(first),
      environmentId: null,
      chat: null,
      app: null,
      agent: "Hub",
      machine: null,
      item: null,
      kind: "stuck",
      urgent: true,
      where: "computer",
      text: `Shared machine logins ${gone ? "expired" : "expire"} ${day(first)}: ${names.join(", ")}. ${gone ? "Re-pair them so the other devices reconnect." : "Re-pair them before then so the other devices stay connected."}`.slice(
        0,
        200,
      ),
      options: [],
      at: new Date(first - EXPIRY_WARNING_MS).toISOString(),
    },
  ];
}
