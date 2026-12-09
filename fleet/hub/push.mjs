// Phone alerts (#55): a new entry on Rigo's Needs you list sends a web push to the phones he
// turned alerts on for. The push carries no data (so nothing to encrypt): the phone's service
// worker (apps/web/public/fleet-push-sw.js) asks the hub what's new and shows it. VAPID keys are
// made once and kept in the hub's data folder; subscriptions sit beside them.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** At most one alert in this window; anything newer goes out when it ends. */
export const ALERT_GAP_MS = 3 * 60_000;
const MAX_SUBSCRIPTIONS = 10;

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");

/** The hub's VAPID key pair: made on first use, kept in `<data>/push-vapid.json` (0600). */
export function loadVapid(dataRoot) {
  const file = NodePath.join(dataRoot, "push-vapid.json");
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const raw = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(jwk.x, "base64url"),
      Buffer.from(jwk.y, "base64url"),
    ]);
    const vapid = {
      publicKey: b64url(raw),
      privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    };
    NodeFS.mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    NodeFS.writeFileSync(file, JSON.stringify(vapid), { mode: 0o600 });
    return vapid;
  }
}

/** The `Authorization` header for one push service (VAPID, RFC 8292). */
export function vapidAuthorization(vapid, endpoint, subject, nowMs = Date.now()) {
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64url(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(nowMs / 1000) + 12 * 60 * 60,
      sub: subject,
    }),
  );
  const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${claims}`), {
    key: vapid.privateKeyPem,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${vapid.publicKey}`;
}

/** A subscription the browser gave, kept only if it is one a push service can use. */
export function cleanSubscription(body) {
  const endpoint = body?.endpoint;
  if (typeof endpoint !== "string" || !/^https:\/\/\S+$/.test(endpoint)) return null;
  return { endpoint, addedAt: new Date().toISOString() };
}

export function readSubscriptions(dataRoot) {
  try {
    const list = JSON.parse(
      NodeFS.readFileSync(NodePath.join(dataRoot, "push-subscriptions.json"), "utf8"),
    );
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function writeSubscriptions(dataRoot, list) {
  NodeFS.writeFileSync(
    NodePath.join(dataRoot, "push-subscriptions.json"),
    JSON.stringify(list.slice(-MAX_SUBSCRIPTIONS)),
    { mode: 0o600 },
  );
}

/**
 * What to do now, given the Needs you ids showing and what was alerted: { send, state }. A need
 * already seen never alerts again; new ones alert at once, or when the gap since the last alert
 * ends. The first look after a start only records what is there.
 */
export function planAlert(state, needIds, nowMs) {
  const seen = new Set(state?.seen ?? []);
  if (!state) return { send: false, state: { seen: [...needIds], lastAt: 0, pending: false } };
  const fresh = needIds.some((id) => !seen.has(id));
  const pending = Boolean(state.pending) || fresh;
  // Keep only what still shows, so a need that comes back later alerts again.
  const next = { seen: [...needIds], lastAt: state.lastAt ?? 0, pending };
  if (!pending) return { send: false, state: next };
  if (nowMs - next.lastAt < ALERT_GAP_MS) return { send: false, state: next };
  return { send: true, state: { ...next, lastAt: nowMs, pending: false } };
}

/** Sends one data-less push to each subscription; drops the ones the push service says are gone. */
export async function sendAlerts({ dataRoot, vapid, subject, log }) {
  const list = readSubscriptions(dataRoot);
  if (list.length === 0) return;
  const keep = [];
  for (const subscription of list) {
    try {
      const response = await fetch(subscription.endpoint, {
        method: "POST",
        headers: {
          authorization: vapidAuthorization(vapid, subscription.endpoint, subject),
          ttl: "3600",
          urgency: "high",
          "content-length": "0",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 404 || response.status === 410) {
        log("push subscription gone", { status: response.status });
        continue;
      }
      if (!response.ok) log("push failed", { status: response.status });
    } catch (error) {
      log("push failed", { error: String(error?.message ?? error) });
    }
    keep.push(subscription);
  }
  if (keep.length !== list.length) writeSubscriptions(dataRoot, keep);
}
