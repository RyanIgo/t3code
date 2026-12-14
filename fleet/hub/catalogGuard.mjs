// Guards for the shared machine logins in the connection catalog: only logins any device can use
// are shared, an old copy never puts back expired ones, and Needs you warns before they expire.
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

const isEntry = (entry) =>
  entry !== null && typeof entry === "object" && typeof entry.connectionId === "string";

const deviceBound = (entry) => entry?.credential?._tag === "DpopConnectionCredential";

/**
 * The catalog text to save and the ids where the hub kept its own login, or `{ error }` (never a
 * throw). Device-bound (DPoP) logins and relay tokens never enter the shared list; an expired
 * shared login gives way to the hub's when the hub's was issued later.
 */
export function keepWorkingLogins(incomingText, currentText, now = Date.now()) {
  const incoming = parse(incomingText);
  if (incoming === null || typeof incoming !== "object" || Array.isArray(incoming)) {
    return { error: "catalog not valid JSON" };
  }
  if (incoming.credentials !== undefined && !Array.isArray(incoming.credentials)) {
    return { error: "catalog credentials must be a list" };
  }
  if ((incoming.credentials ?? []).some((entry) => !isEntry(entry))) {
    return { error: "catalog credentials must each name a connection" };
  }
  const current = parse(currentText);
  const hub = new Map(
    (Array.isArray(current?.credentials) ? current.credentials : [])
      .filter((entry) => isEntry(entry) && !deviceBound(entry))
      .map((entry) => [entry.connectionId, entry]),
  );
  const kept = [];
  let changed = false;
  if (Array.isArray(incoming.credentials)) {
    incoming.credentials = incoming.credentials.flatMap((entry) => {
      const theirs = hub.get(entry.connectionId);
      if (deviceBound(entry)) {
        changed = true;
        if (!theirs) return [];
        kept.push(entry.connectionId);
        return [theirs];
      }
      if (theirs && expired(entry, now) && newer(theirs, entry)) {
        changed = true;
        kept.push(entry.connectionId);
        return [theirs];
      }
      return [entry];
    });
  }
  if (Array.isArray(incoming.remoteDpopTokens) && incoming.remoteDpopTokens.length > 0) {
    changed = true;
    incoming.remoteDpopTokens = [];
  }
  return changed ? { text: JSON.stringify(incoming), kept } : { text: incomingText, kept };
}

/**
 * The catalog as the hub serves it: device-bound (DPoP) logins and relay tokens left out, whatever
 * is stored (a catalog saved before the guard may hold some). The stored text is not changed.
 */
export function servedCatalog(text) {
  const catalog = parse(text);
  if (catalog === null || typeof catalog !== "object" || Array.isArray(catalog)) return text;
  let changed = false;
  if (Array.isArray(catalog.credentials) && catalog.credentials.some(deviceBound)) {
    catalog.credentials = catalog.credentials.filter((entry) => !deviceBound(entry));
    changed = true;
  }
  if (Array.isArray(catalog.remoteDpopTokens) && catalog.remoteDpopTokens.length > 0) {
    catalog.remoteDpopTokens = [];
    changed = true;
  }
  return changed ? JSON.stringify(catalog) : text;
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
