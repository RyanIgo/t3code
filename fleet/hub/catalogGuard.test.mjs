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

// Nov 12 bearer logins (30 days, expired Dec 12) and the Dec 14 re-pairing.
const OLD_BEARER_IAT = 1794499471274;
const OLD_BEARER_EXP = 1797091471274;

describe("keepWorkingLogins", () => {
  const credentialsOf = (text) => JSON.parse(text).credentials;
  const entryFor = (text, connectionId) =>
    credentialsOf(text).find((entry) => entry.connectionId === connectionId);

  it("keeps the hub's shared logins when an old tab pushes the expired list (v286→v287 shape)", () => {
    // The hub now holds the 90-day shared logins made on Dec 14 (any device) for B-E.
    const SHARED_IAT = Date.parse("2026-12-14T16:00:00Z");
    const SHARED_EXP = SHARED_IAT + 90 * 24 * HOUR;
    const hub = catalog([
      bearer(B, SHARED_IAT, SHARED_EXP),
      bearer(C, SHARED_IAT + 1, SHARED_EXP + 1),
      bearer(D, SHARED_IAT + 2, SHARED_EXP + 2),
      bearer(E, SHARED_IAT + 3, SHARED_EXP + 3),
    ]);
    // The old tab's list, as at v287: Nov 12 logins that expired Dec 12, and device-bound ones.
    const incoming = catalog([
      bearer(C, OLD_BEARER_IAT, OLD_BEARER_EXP),
      bearer(B, OLD_BEARER_IAT + 322786, OLD_BEARER_EXP + 322786),
      bearer(D, OLD_BEARER_IAT + 407621, OLD_BEARER_EXP + 407621),
      dpop(E, 1796312019577, 1796312019577 + HOUR),
      dpop(A, 1797256447545, 1797256447545 + HOUR),
    ]);
    const now = Date.parse("2026-12-14T17:54:07.661Z");
    const result = keepWorkingLogins(incoming, hub, now);
    expect(result.kept).toEqual([C, B, D, E]);
    for (const id of [B, C, D, E]) expect(entryFor(result.text, id)).toEqual(entryFor(hub, id));
    // A's login only works on the device that paired it: never shared.
    expect(entryFor(result.text, A)).toBeUndefined();
  });

  it("keeps device-bound logins out of the shared list (v292→v293 shape)", () => {
    const hub = catalog([
      bearer(C, OLD_BEARER_IAT, OLD_BEARER_EXP),
      bearer(B, OLD_BEARER_IAT + 322786, OLD_BEARER_EXP + 322786),
      bearer(D, OLD_BEARER_IAT + 407621, OLD_BEARER_EXP + 407621),
      dpop(E, 1796312019577, 1796312019577 + HOUR),
      dpop(A, 1797259987546, 1797259987546 + HOUR),
    ]);
    // The Dec 14 re-pairing from a hub tab, before pairing there made shared logins.
    const incoming = catalog([
      dpop(A, 1797249367544, 1797249367544 + HOUR),
      dpop(C, 1797259232050, 1797259232050 + HOUR),
      dpop(D, 1797259249380, 1797259249380 + HOUR),
      dpop(E, 1797259266172, 1797259266172 + HOUR),
      dpop(B, 1797262657065, 1797262657065 + HOUR),
    ]);
    const now = Date.parse("2026-12-14T15:37:37.108Z");
    const result = keepWorkingLogins(incoming, hub, now);
    expect(result.kept).toEqual([C, D, B]);
    expect(credentialsOf(result.text).map((entry) => entry.credential._tag)).toEqual([
      "BearerConnectionCredential",
      "BearerConnectionCredential",
      "BearerConnectionCredential",
    ]);
  });

  it("lets a newer shared login through over the hub's expired one", () => {
    const now = Date.parse("2026-12-14T16:00:00Z");
    const hub = catalog([bearer(B, OLD_BEARER_IAT, OLD_BEARER_EXP)]);
    const incoming = catalog([bearer(B, now, now + 90 * 24 * HOUR)]);
    expect(keepWorkingLogins(incoming, hub, now)).toEqual({ text: incoming, kept: [] });
  });

  it("drops the relay's device-bound tokens", () => {
    const now = Date.parse("2027-01-10T00:00:00Z");
    const incoming = JSON.stringify({
      targets: [],
      credentials: [],
      remoteDpopTokens: [{ environmentId: "env-fake", accessToken: "fake-token" }],
    });
    expect(JSON.parse(keepWorkingLogins(incoming, null, now).text).remoteDpopTokens).toEqual([]);
  });

  it("passes the document through untouched when nothing changes", () => {
    const now = Date.parse("2027-01-10T00:00:00Z");
    const text = catalog([bearer(A, now - HOUR, now + 24 * HOUR)]);
    expect(keepWorkingLogins(text, catalog([]), now)).toEqual({ text, kept: [] });
    expect(keepWorkingLogins(text, null, now)).toEqual({ text, kept: [] });
    expect(keepWorkingLogins(text, "not json", now)).toEqual({ text, kept: [] });
  });

  it("refuses a catalog it can't read instead of throwing", () => {
    const hub = catalog([]);
    expect(keepWorkingLogins("not json", hub)).toEqual({ error: "catalog not valid JSON" });
    expect(keepWorkingLogins("[]", hub)).toEqual({ error: "catalog not valid JSON" });
    expect(keepWorkingLogins(JSON.stringify({ credentials: {} }), hub).error).toMatch(/list/);
    for (const bad of [null, 5, {}, { credential: {} }])
      expect(keepWorkingLogins(JSON.stringify({ credentials: [bad] }), hub).error).toMatch(
        /name a connection/,
      );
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
