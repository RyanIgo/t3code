import { describe, expect, it } from "vite-plus/test";

import { keepWorkingLogins, loginExpiryNeeds, LOGIN_EXPIRY_THREAD } from "./catalogGuard.mjs";

// Fixtures follow the structure and timestamps of the hub's catalog history (v286→v287,
// v292→v293, 2026-12-14). Every token is made up: fake claims and a fake signature.
const fakeToken = (iat, exp, method) =>
  `${Buffer.from(JSON.stringify({ v: 1, sid: "fake-session", iat, exp, method })).toString("base64url")}.fake-signature`;
const bearer = (id, iat, exp) => ({
  connectionId: id,
  credential: {
    _tag: "BearerConnectionCredential",
    token: fakeToken(iat, exp, "bearer-access-token"),
  },
});
const dpop = (id, iat, exp) => ({
  connectionId: id,
  credential: {
    _tag: "DpopConnectionCredential",
    accessToken: fakeToken(iat, exp, "dpop-access-token"),
    expiresAtEpochMs: exp,
  },
});
const HOUR = 3_600_000;
const id = (host) => `bearer:fake-${host}:https://${host}.example.ts.net`;
const [A, B, C, D, E] = ["machine-a", "machine-b", "machine-c", "machine-d", "machine-e"].map(id);
const catalog = (credentials) =>
  JSON.stringify({
    schemaVersion: 1,
    targets: [],
    profiles: [],
    credentials,
    remoteDpopTokens: [],
    disabledEnvironmentIds: [],
  });
const kinds = (text) =>
  Object.fromEntries(
    JSON.parse(text).credentials.map((entry) => [entry.connectionId, entry.credential._tag]),
  );

// Nov 12 bearer logins (30 days, expired Dec 12) and the Dec 14 re-pairing.
const OLD_BEARER_IAT = 1794499471274;
const OLD_BEARER_EXP = 1797091471274;

describe("keepWorkingLogins", () => {
  it("keeps the hub's re-paired logins when an old tab pushes the expired list (v286→v287)", () => {
    const hub = catalog([
      dpop(A, 1797249367544, 1797249367544 + HOUR),
      dpop(B, 1797255578014, 1797255578014 + HOUR),
      dpop(C, 1797255692979, 1797255692979 + HOUR),
      dpop(D, 1797255710342, 1797255710342 + HOUR),
      dpop(E, 1797255726666, 1797255726666 + HOUR),
    ]);
    const incoming = catalog([
      bearer(C, OLD_BEARER_IAT, OLD_BEARER_EXP),
      bearer(B, OLD_BEARER_IAT + 322786, OLD_BEARER_EXP + 322786),
      bearer(D, OLD_BEARER_IAT + 407621, OLD_BEARER_EXP + 407621),
      dpop(E, 1796312019577, 1796312019577 + HOUR),
      // This device renewed its own login since: newer than the hub's, so it goes through.
      dpop(A, 1797256447545, 1797256447545 + HOUR),
    ]);
    const now = Date.parse("2026-12-14T13:54:07.661Z");
    const result = keepWorkingLogins(incoming, hub, now);
    expect(result.kept.sort()).toEqual([B, C, D, E].sort());
    const saved = JSON.parse(result.text).credentials;
    const hubEntries = JSON.parse(hub).credentials;
    for (const kept of [B, C, D, E])
      expect(saved.find((entry) => entry.connectionId === kept)).toEqual(
        hubEntries.find((entry) => entry.connectionId === kept),
      );
    expect(saved.find((entry) => entry.connectionId === A)).toEqual(
      JSON.parse(incoming).credentials[4],
    );
  });

  it("lets a fresh re-pairing through over the hub's expired logins (v292→v293)", () => {
    const hub = catalog([
      bearer(C, OLD_BEARER_IAT, OLD_BEARER_EXP),
      bearer(B, OLD_BEARER_IAT + 322786, OLD_BEARER_EXP + 322786),
      bearer(D, OLD_BEARER_IAT + 407621, OLD_BEARER_EXP + 407621),
      dpop(E, 1796312019577, 1796312019577 + HOUR),
      dpop(A, 1797259987546, 1797259987546 + HOUR),
    ]);
    const incoming = catalog([
      dpop(A, 1797249367544, 1797249367544 + HOUR),
      dpop(C, 1797259232050, 1797259232050 + HOUR),
      dpop(D, 1797259249380, 1797259249380 + HOUR),
      dpop(E, 1797259266172, 1797259266172 + HOUR),
      dpop(B, 1797262657065, 1797262657065 + HOUR),
    ]);
    const now = Date.parse("2026-12-14T15:37:37.108Z");
    const result = keepWorkingLogins(incoming, hub, now);
    // The new logins replace the hub's expired ones; only A, which this device holds an older,
    // expired copy of, keeps the hub's newer working login.
    expect(result.kept).toEqual([A]);
    const saved = JSON.parse(result.text).credentials;
    const incomingEntries = JSON.parse(incoming).credentials;
    for (const through of [B, C, D, E])
      expect(saved.find((entry) => entry.connectionId === through)).toEqual(
        incomingEntries.find((entry) => entry.connectionId === through),
      );
  });

  it("never swaps a working shared login for a device-bound one", () => {
    const now = Date.parse("2027-01-10T00:00:00Z");
    const hub = catalog([bearer(A, now - 10 * 24 * HOUR, now + 80 * 24 * HOUR)]);
    const incoming = catalog([dpop(A, now - HOUR, now + HOUR)]);
    const result = keepWorkingLogins(incoming, hub, now);
    expect(result.kept).toEqual([A]);
    expect(kinds(result.text)).toEqual({ [A]: "BearerConnectionCredential" });
  });

  it("passes the document through untouched when nothing is kept or it can't be read", () => {
    const now = Date.parse("2027-01-10T00:00:00Z");
    const text = catalog([bearer(A, now - HOUR, now + 24 * HOUR)]);
    expect(keepWorkingLogins(text, catalog([]), now)).toEqual({ text, kept: [] });
    expect(keepWorkingLogins(text, null, now)).toEqual({ text, kept: [] });
    expect(keepWorkingLogins("not json", text, now)).toEqual({ text: "not json", kept: [] });
  });
});

describe("loginExpiryNeeds", () => {
  // The logins re-paired on Dec 14 expire 2027-03-21; the warning shows from 2027-03-14.
  const EXP = Date.parse("2027-03-21T12:00:00Z");
  const shared = JSON.stringify({
    profiles: [{ connectionId: A, label: "Fake Machine A" }],
    credentials: [
      bearer(A, EXP - 90 * 24 * HOUR, EXP),
      bearer(B, EXP - 90 * 24 * HOUR, EXP + 2 * HOUR),
      bearer(C, EXP - 30 * 24 * HOUR, EXP + 40 * 24 * HOUR),
      dpop(D, EXP - HOUR, EXP + 7 * 24 * HOUR),
    ],
  });

  it("is quiet until a week before a shared login expires", () => {
    expect(loginExpiryNeeds(shared, Date.parse("2027-03-14T11:59:59Z"))).toEqual([]);
  });

  it("raises one Needs you entry a week ahead, naming the machines", () => {
    expect(loginExpiryNeeds(shared, Date.parse("2027-03-14T12:00:00Z"))[0].text).toMatch(
      /: Fake Machine A\. /,
    );
    // Two hours on, machine-b's login is a week from expiry too: still one entry, both named.
    const needs = loginExpiryNeeds(shared, Date.parse("2027-03-14T14:00:00Z"));
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({
      id: `${LOGIN_EXPIRY_THREAD}:expiry-2027-03-21`,
      threadId: LOGIN_EXPIRY_THREAD,
      loginExpiry: "2027-03-21",
      item: null,
      kind: "stuck",
      options: [],
      at: "2027-03-14T12:00:00.000Z",
    });
    expect(needs[0].text).toBe(
      "Shared machine logins expire 2027-03-21: Fake Machine A, machine-b. Re-pair them before then so the other devices stay connected.",
    );
    expect(needs[0].text).not.toMatch(/fake-signature/);
  });

  it("stays up after expiry until the logins are replaced", () => {
    const after = Date.parse("2027-03-22T00:00:00Z");
    expect(loginExpiryNeeds(shared, after)[0].text).toMatch(
      /^Shared machine logins expired 2027-03-21/,
    );
    const renewed = JSON.stringify({
      credentials: [bearer(A, after, after + 90 * 24 * HOUR), dpop(D, after, after + HOUR)],
    });
    expect(loginExpiryNeeds(renewed, after)).toEqual([]);
  });

  it("ignores device-bound logins and unreadable catalogs", () => {
    const now = Date.parse("2027-03-20T00:00:00Z");
    expect(
      loginExpiryNeeds(JSON.stringify({ credentials: [dpop(D, now, now + HOUR)] }), now),
    ).toEqual([]);
    expect(loginExpiryNeeds(null, now)).toEqual([]);
    expect(loginExpiryNeeds("not json", now)).toEqual([]);
  });
});
