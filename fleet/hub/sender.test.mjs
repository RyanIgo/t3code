import { describe, expect, it } from "vite-plus/test";

import { knownHelpers, senderError, senderOf, withSender } from "./sender.mjs";

const DEV = "thread:dev-thread-0001";
const HELPER = "thread:helper-chat-0002";
const OTHER = "thread:other-chat-0003";

describe("#86: the hub checks which chat sent each change", () => {
  const helpers = new Set([HELPER]);

  it("reads the sending chat from the desk's header", () => {
    expect(senderOf({ "x-t3-thread": ` ${HELPER} ` })).toBe(HELPER);
    expect(senderOf({})).toBeNull();
    expect(senderOf({ "x-t3-thread": "bad id with spaces" })).toBeNull();
  });

  it("refuses a helper naming its dev thread as itself (the #84 hole)", () => {
    const error = senderError({
      sender: HELPER,
      body: { op: "release-hand", batch: "b1", helper: HELPER, actor: DEV },
      owner: DEV,
      helpers,
    });
    expect(error).toMatch(/helper of this dev thread.*can't act as the dev thread/);
    expect(
      senderError({ sender: HELPER, body: { op: "status", actor: DEV }, owner: DEV, helpers }),
    ).toMatch(/can't act as the dev thread/);
  });

  it("refuses any chat naming another chat", () => {
    expect(
      senderError({ sender: OTHER, body: { op: "comment", actor: HELPER }, owner: DEV, helpers }),
    ).toMatch(/came from chat .* names chat .*acts only as itself/);
  });

  it("refuses a release hand-off from anyone but the dev thread", () => {
    expect(
      senderError({
        sender: HELPER,
        body: { op: "release-hand", actor: HELPER },
        owner: DEV,
        helpers,
      }),
    ).toMatch(/only the dev thread hands/);
    // No header (an older desk): the named chat is checked.
    expect(
      senderError({
        sender: null,
        body: { op: "release-hand", actor: HELPER },
        owner: DEV,
        helpers,
      }),
    ).toMatch(/only the dev thread hands/);
  });

  it("keeps today's flows working", () => {
    // The dev thread on its own items, a hand-off included.
    expect(
      senderError({ sender: DEV, body: { op: "release-hand", actor: DEV }, owner: DEV, helpers }),
    ).toBeNull();
    // A helper checking in on the dev thread's items as itself.
    expect(
      senderError({ sender: HELPER, body: { op: "progress", actor: HELPER }, owner: DEV, helpers }),
    ).toBeNull();
    // Rigo's page: no header, no actor.
    expect(
      senderError({ sender: null, body: { op: "release-approve" }, owner: DEV, helpers }),
    ).toBeNull();
  });

  it("a write that names no chat counts as the sending chat's, not the dev thread's", () => {
    expect(withSender({ op: "comment" }, HELPER)).toEqual({ op: "comment", actor: HELPER });
    expect(withSender({ op: "comment", actor: HELPER }, OTHER)).toEqual({
      op: "comment",
      actor: HELPER,
    });
    expect(withSender({ op: "comment" }, null)).toEqual({ op: "comment" });
  });

  it("knows a dev thread's helpers from the machines, desk roles, items, batches and check-ins", () => {
    const threads = new Map([
      ["thread:child-0001", { lineage: { parentThreadId: DEV } }],
      ["thread:delegated-0002", { delegatedFrom: { threadId: DEV } }],
      ["thread:unrelated-0003", { lineage: { parentThreadId: OTHER } }],
    ]);
    const work = { "thread:role-0004": { role: "helper", parent: DEV } };
    const state = {
      items: [
        { helper: { thread: "thread:item-0005" }, pastHelpers: [{ thread: "thread:past-0006" }] },
      ],
      batches: [{ releaseHelper: { thread: "thread:release-0007" } }],
      activity: [{ actor: "thread:checkin-0008" }, { actor: DEV }],
    };
    expect([...knownHelpers({ owner: DEV, state, work, threads })].toSorted()).toEqual(
      [
        "thread:checkin-0008",
        "thread:child-0001",
        "thread:delegated-0002",
        "thread:item-0005",
        "thread:past-0006",
        "thread:release-0007",
        "thread:role-0004",
      ].toSorted(),
    );
  });
});
