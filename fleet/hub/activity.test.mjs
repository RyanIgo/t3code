import { describe, expect, it } from "vite-plus/test";

import {
  activityEntry,
  activityView,
  activityWhat,
  actorKind,
  actorOf,
  auditActivity,
  hubBuild,
  hubEnvironment,
  MAX_ACTIVITY,
  recordActivity,
  stampFilter,
  writeStamp,
} from "./activity.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const OWNER = "mcp:launch:owner-thread";
const HELPER = "mcp:launch:helper-thread";
let n = 0;

/** Applies an op the way the hub does: change, then log it with the caller's actor. */
function run(state, body, by = "agent") {
  const at = `2026-12-10T10:00:${String(n).padStart(2, "0")}Z`;
  const result = changeItems(state, body, { at, by, id: `id${++n}` });
  if (result.error) throw new Error(result.error);
  recordActivity(result.state, activityEntry(body, result, { at, by, actor: actorOf(body) }));
  return result.state;
}

describe("work item activity (#67)", () => {
  it("logs each op with who made it: Rigo, the owning chat, a helper", () => {
    let state = run(emptyItems(), { op: "create", title: "Header overlaps" }, "rigo@example.com");
    state = run(state, { op: "progress", item: 1, stage: "building", text: "on it", actor: OWNER });
    state = run(state, {
      op: "comment",
      item: 1,
      kind: "note",
      text: "fixed\nmore",
      actor: HELPER,
    });
    state = run(state, {
      op: "comment",
      item: 1,
      kind: "test",
      build: "abc1234",
      preview: "http://localhost:5173/",
      text: "Header fits",
      actor: OWNER,
    });
    state = run(state, { op: "status", item: 1, status: "test" });
    const view = activityView(state, OWNER);
    expect(view.map((entry) => [entry.kind, entry.what])).toEqual([
      ["rigo", "added bug: Header overlaps"],
      ["dev", "building: on it"],
      ["helper", "note: fixed"],
      ["dev", "card posted: Header fits"],
      ["agent", "status → test"],
    ]);
    expect(view[2]).toMatchObject({ item: 1, actor: HELPER, by: "agent" });
  });

  it("shows a merge by its commit", () => {
    expect(
      activityWhat({ op: "progress", stage: "merged", text: "Merged at 1a2b3c4d: the log" }, {}),
    ).toBe("merged 1a2b3c4d");
    expect(activityWhat({ op: "progress", stage: "merged", text: "on dev" }, {})).toBe(
      "merged: on dev",
    );
  });

  it("ties a deploy step to the items it carries", () => {
    let state = run(emptyItems(), { op: "create", title: "A" }, "rigo");
    // #65: a deploy starts only under a release batch Rigo approved.
    state = run(state, { op: "release-propose", items: [1], summary: "A", actor: OWNER });
    state = run(state, { op: "release-approve", batch: 1 }, "rigo");
    state = run(state, { op: "deploy-start", text: "building", actor: OWNER });
    expect(state.activity.at(-1)).toMatchObject({
      op: "deploy-start",
      item: null,
      what: "deploy started: building",
      actor: OWNER,
    });
    expect(Array.isArray(state.activity.at(-1).items)).toBe(true);
  });

  it("skips reads and ignores an actor that isn't a thread id or isn't an agent's", () => {
    expect(activityWhat({ op: "seen" }, {})).toBeNull();
    expect(activityEntry({ op: "seen" }, {}, { at: "x", by: "rigo" })).toBeNull();
    expect(actorOf({ actor: "bad id!" })).toBeNull();
    expect(
      activityEntry(
        { op: "update", actor: OWNER },
        { item: { number: 2 } },
        {
          at: "x",
          by: "rigo",
          actor: OWNER,
        },
      ).actor,
    ).toBeNull();
  });

  it("reads records from before the log as the agent", () => {
    expect(actorKind({ by: "agent" }, OWNER)).toBe("agent");
    expect(actorKind({ by: "agent", actor: null }, OWNER)).toBe("agent");
    expect(activityView(undefined, OWNER)).toEqual([]);
  });

  it("keeps the newest lines only", () => {
    const state = { activity: [] };
    for (let i = 0; i < MAX_ACTIVITY + 5; i += 1)
      recordActivity(state, { at: String(i), by: "rigo", what: "x" });
    expect(state.activity).toHaveLength(MAX_ACTIVITY);
    expect(state.activity[0].at).toBe("5");
  });

  it("audits a chat since a time, with each item's title", () => {
    let state = run(emptyItems(), { op: "create", title: "Header overlaps" }, "rigo");
    state.activity[0].at = "2026-12-01T00:00:00Z";
    state = run(state, { op: "comment", item: 1, kind: "note", text: "done", actor: HELPER });
    const all = auditActivity(state, OWNER);
    expect(all).toHaveLength(2);
    const recent = auditActivity(state, OWNER, "2026-12-05T00:00:00Z");
    expect(recent).toEqual([
      expect.objectContaining({ kind: "helper", title: "Header overlaps", what: "note: done" }),
    ]);
  });
});

describe("who/where stamps (#70)", () => {
  const LIVE = { environment: "live", build: "abc1234def56" };

  it("the hub, not the caller, sets environment and build", () => {
    expect(hubEnvironment({})).toBe("live");
    expect(hubEnvironment({ HUB_MIRROR_CHATS_FROM: "https://hub" })).toBe("preview");
    expect(hubEnvironment({ HUB_ENV: "live", HUB_MIRROR_CHATS_FROM: "https://hub" })).toBe("live");
    expect(hubEnvironment({ HUB_ENV: "staging" })).toBe("live");
    expect(hubBuild({}, "abc1234def56-dirty\n")).toBe("abc1234def56-dirty");
    expect(hubBuild({ HUB_BUILD: "feed1234" }, "abc1234def56")).toBe("feed1234");
    expect(hubBuild({}, null)).toBeNull();
    const stamp = writeStamp({ environment: "preview", build: "x", actor: OWNER }, LIVE);
    expect(stamp).toEqual({
      actor: "agent",
      chat: OWNER,
      environment: "live",
      build: "abc1234def56",
    });
  });

  it("counts a write as Rigo only with his sign-in; a page claiming Rigo is unattributed", () => {
    expect(writeStamp({ by: "Rigo" }, LIVE).actor).toBe("unattributed");
    expect(writeStamp({ by: "agent" }, LIVE).actor).toBe("unattributed");
    expect(writeStamp({ by: "Rigo" }, { ...LIVE, rigo: true })).toMatchObject({
      actor: "rigo",
      chat: null,
    });
  });

  it("logs the stamp and files each line under its Activity filter", () => {
    const log = (body, by, stamp) => {
      const at = `2026-12-10T11:00:${String(++n).padStart(2, "0")}Z`;
      const result = changeItems(state, body, { at, by, id: `id${n}` });
      if (result.error) throw new Error(result.error);
      recordActivity(
        result.state,
        activityEntry(body, result, { at, by, actor: actorOf(body), stamp }),
      );
      return result.state;
    };
    let state = emptyItems();
    const preview = { environment: "preview", build: "abc1234def56" };
    const create = { op: "create", title: "Stamped" };
    state = log(create, "Rigo", writeStamp(create, preview));
    const testing = { op: "comment", item: 1, text: "tried it", actor: HELPER };
    state = log(testing, "agent", writeStamp(testing, preview));
    const onPreview = { op: "comment", item: 1, text: "looks right" };
    state = log(onPreview, "Rigo", writeStamp(onPreview, { ...preview, rigo: true }));
    const onLive = { op: "comment", item: 1, text: "ship it" };
    state = log(onLive, "Rigo", writeStamp(onLive, { ...LIVE, rigo: true }));
    const agentLive = { op: "comment", item: 1, text: "merged", actor: OWNER };
    state = log(agentLive, "agent", writeStamp(agentLive, LIVE));
    const view = activityView(state, OWNER);
    expect(view.map((entry) => [entry.kind, entry.filter])).toEqual([
      ["unattributed", null],
      ["helper", "agent-testing"],
      ["rigo", "rigo-preview"],
      ["rigo", "rigo-live"],
      ["dev", null],
    ]);
    expect(view[0].stamp).toEqual({
      actor: "unattributed",
      chat: null,
      environment: "preview",
      build: "abc1234def56",
    });
    expect(stampFilter(undefined)).toBeNull();
  });
});

describe("Rigo's override in the log (#68)", () => {
  it("logs the override with his reason", () => {
    // #89: Deploy anyway reads as a bypass in the log, with Rigo's reason.
    expect(
      activityWhat({ op: "deploy-request", urgency: "now", anyway: { reason: "demo at 3" } }, {}),
    ).toBe("asked for a deploy anyway (bypass): demo at 3");
    expect(activityWhat({ op: "deploy-request", urgency: "now", anyway: {} }, {})).toBe(
      "asked for a deploy anyway (bypass)",
    );
    expect(activityWhat({ op: "release-override", reason: "hub was down" }, {})).toBe(
      "overrode the batch step: hub was down",
    );
  });
});
