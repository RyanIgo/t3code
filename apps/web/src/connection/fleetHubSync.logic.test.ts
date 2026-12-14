import { describe, expect, it } from "vite-plus/test";

import { formatSyncAge, hasRemoteAdditions, mergeCatalogDocuments } from "./fleetHubSync.logic";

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
