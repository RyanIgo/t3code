import { describe, expect, it } from "vite-plus/test";

import {
  formatSyncAge,
  hasRemoteAdditions,
  hubTextForDevice,
  mergeCatalogDocuments,
  sharedCatalog,
  withDeviceLogins,
} from "./fleetHubSync.logic";

const target = (id: string, label = id) => ({ connectionId: id, label });
const credential = (id: string, token = `t-${id}`) => ({ connectionId: id, credential: token });
const doc = (ids: string[], extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  targets: ids.map((id) => target(id)),
  credentials: ids.map((id) => credential(id)),
  disabledEnvironmentIds: [],
  ...extra,
});
const ids = (document: Record<string, unknown>) =>
  (document.targets as { connectionId: string }[]).map((entry) => entry.connectionId);

describe("mergeCatalogDocuments", () => {
  it("keeps machines added on either device", () => {
    const merged = mergeCatalogDocuments(doc(["a"]), doc(["a", "here"]), doc(["a", "there"]));
    expect(ids(merged)).toEqual(["a", "here", "there"]);
    expect((merged.credentials as unknown[]).length).toBe(3);
  });

  it("honours removals on either device", () => {
    expect(ids(mergeCatalogDocuments(doc(["a", "b"]), doc(["a"]), doc(["a", "b"])))).toEqual(["a"]);
    expect(ids(mergeCatalogDocuments(doc(["a", "b"]), doc(["a", "b"]), doc(["a"])))).toEqual(["a"]);
  });

  it("keeps an entry this device changed even if the hub removed it", () => {
    const local = { ...doc(["a"]), targets: [target("a", "renamed")] };
    expect(ids(mergeCatalogDocuments(doc(["a"]), local, doc([])))).toEqual(["a"]);
  });

  it("prefers this device's version of an entry both changed", () => {
    const local = { ...doc(["a"]), credentials: [credential("a", "new-here")] };
    const remote = { ...doc(["a"]), credentials: [credential("a", "new-there")] };
    expect(mergeCatalogDocuments(doc(["a"]), local, remote).credentials).toEqual([
      credential("a", "new-here"),
    ]);
  });

  // regression: an old tab whose login was unchanged since its last sync put the expired
  // login back over the one the hub got from a fresh pairing.
  it("takes the hub's newer entry when this device's copy is unchanged since the last sync", () => {
    const stale = {
      ...doc(["a", "b"]),
      credentials: [credential("a", "expired"), credential("b")],
    };
    const remote = {
      ...doc(["a", "b"]),
      credentials: [credential("a", "re-paired"), credential("b")],
    };
    expect(mergeCatalogDocuments(stale, stale, remote).credentials).toEqual([
      credential("a", "re-paired"),
      credential("b"),
    ]);
  });

  it("merges disabled machines as a set and adopts everything on a first sync", () => {
    const merged = mergeCatalogDocuments(
      null,
      doc(["a"], { disabledEnvironmentIds: ["x"] }),
      doc(["b"], { disabledEnvironmentIds: ["y"] }),
    );
    expect(ids(merged)).toEqual(["a", "b"]);
    expect(merged.disabledEnvironmentIds).toEqual(["x", "y"]);
  });
});

// Logins bound to one device's key only work there; the hub shares the rest. Fake values only.
const shared = (id: string) => ({
  connectionId: id,
  credential: { _tag: "BearerConnectionCredential", token: `fake-shared-${id}` },
});
const bound = (id: string) => ({
  connectionId: id,
  credential: { _tag: "DpopConnectionCredential", accessToken: `fake-bound-${id}` },
});

describe("sharedCatalog", () => {
  it("leaves this device's device-bound logins and relay tokens out of what the hub gets", () => {
    const document = {
      ...doc(["a", "b"]),
      credentials: [shared("a"), bound("b")],
      remoteDpopTokens: [{ environmentId: "env-fake" }],
    };
    expect(sharedCatalog(document)).toEqual({
      ...document,
      credentials: [shared("a")],
      remoteDpopTokens: [],
    });
  });
});

describe("withDeviceLogins", () => {
  it("keeps this device's own logins for machines the hub has no shared login for", () => {
    const hub = { ...doc(["a", "b", "c"]), credentials: [shared("a"), shared("b")] };
    const device = {
      ...doc(["a", "b", "c"]),
      credentials: [bound("b"), bound("c")],
      remoteDpopTokens: [{ environmentId: "env-fake" }],
    };
    expect(withDeviceLogins(hub, device)).toEqual({
      ...hub,
      credentials: [shared("a"), shared("b"), bound("c")],
      remoteDpopTokens: [{ environmentId: "env-fake" }],
    });
    expect(withDeviceLogins(hub, null)).toBe(hub);
  });

  it("keeps the hub's text as saved unless this device adds its own logins", () => {
    const hubText = JSON.stringify({ ...doc(["a", "c"]), credentials: [shared("a")] });
    expect(hubTextForDevice(hubText, null)).toBe(hubText);
    expect(hubTextForDevice("not json", null)).toBe("not json");
    const device = JSON.stringify({ ...doc(["a", "c"]), credentials: [bound("c")] });
    expect(JSON.parse(hubTextForDevice(hubText, device)).credentials).toEqual([
      shared("a"),
      bound("c"),
    ]);
  });

  // regression: an older hub served another device's device-bound logins and relay tokens, and
  // a fresh device took them into its own list.
  it("never takes another device's device-bound logins or relay tokens from the hub", () => {
    const hubText = JSON.stringify({
      ...doc(["a", "z"]),
      credentials: [shared("a"), bound("z")],
      remoteDpopTokens: [{ environmentId: "env-fake", accessToken: "fake-relay" }],
    });
    const taken = JSON.parse(hubTextForDevice(hubText, null));
    expect(taken.credentials).toEqual([shared("a")]);
    expect(taken.remoteDpopTokens).toEqual([]);
  });
});

describe("hasRemoteAdditions", () => {
  it("is true only when the merge brought in entries this device lacks", () => {
    expect(hasRemoteAdditions(doc(["a"]), doc(["a", "b"]))).toBe(true);
    expect(hasRemoteAdditions(doc(["a", "b"]), doc(["a"]))).toBe(false);
  });
});

describe("formatSyncAge", () => {
  const nowMs = Date.parse("2026-12-01T12:00:00.000Z");
  it.each([
    ["2026-12-01T11:59:15.000Z", "45s"],
    ["2026-12-01T11:48:00.000Z", "12m"],
    ["2026-12-01T09:00:00.000Z", "3h"],
    ["2026-11-28T12:00:00.000Z", "3d"],
    ["2026-12-01T12:05:00.000Z", "0s"],
  ])("%s reads as %s", (since, age) => {
    expect(formatSyncAge(since, nowMs)).toBe(age);
  });

  it("has no age without a valid time", () => {
    expect(formatSyncAge(null, nowMs)).toBeNull();
    expect(formatSyncAge("soon", nowMs)).toBeNull();
  });
});
