import { describe, expect, it } from "vite-plus/test";

import {
  approveForDeploy,
  batchClearance,
  bindBatch,
  changeBatches,
  itemPassed,
  shipsUnflagged,
  unflaggedBlockers,
} from "./releaseBatches.mjs";

describe("release batch clearance (#65, the script gate)", () => {
  const chats = (batch, deploys = []) => ({ "chat-1": { batches: [batch], deploys } });

  it("clears an approved batch that's unused or bound to the running deploy", () => {
    expect(
      batchClearance(chats({ id: "b1", number: 1, status: "approved", deploy: null }), "b1"),
    ).toMatchObject({
      ok: true,
      threadId: "chat-1",
    });
    expect(
      batchClearance(
        chats({ id: "b1", number: 1, status: "approved", deploy: "d1" }, [
          { id: "d1", status: "running" },
        ]),
        "b1",
      ).ok,
    ).toBe(true);
  });

  it("refuses a proposed, declined or used batch, and an unknown id", () => {
    for (const status of ["proposed", "declined", "used", "withdrawn"])
      expect(batchClearance(chats({ id: "b1", number: 1, status }), "b1")).toMatchObject({
        ok: false,
        error: expect.stringContaining(status),
      });
    expect(batchClearance(chats({ id: "b1", number: 1, status: "approved" }), "zz").ok).toBe(false);
  });

  it("an item has passed when Done, not when closed as Won't do", () => {
    expect(itemPassed({ status: "done" })).toBe(true);
    expect(itemPassed({ status: "test" })).toBe(false);
    expect(itemPassed({ status: "done", wontDo: { reason: "x" } })).toBe(false);
  });
});

describe("#69: unpassed work ships dark; unflaggable work blocks the batch", () => {
  const at = "2026-12-10T10:00:00Z";
  const agent = { at, id: "b-new", who: "chat-1", rigo: false };
  const rigo = { at, id: "b-new", who: "rigo", rigo: true };
  const stateWith = (...items) => ({
    items: items.map((over, index) => ({
      id: `wi_${index + 1}`,
      number: index + 1,
      title: `Item ${index + 1}`,
      status: "test",
      flagged: true,
      ...over,
    })),
    batches: [],
    deploys: [],
  });

  it("an item behind its flag never blocks, passed or not", () => {
    const state = stateWith({ status: "done" }, { status: "test" });
    expect(unflaggedBlockers(state)).toEqual([]);
    expect(
      changeBatches(state, { op: "release-propose", items: [1], summary: "A" }, agent).error,
    ).toBeUndefined();
  });

  it("an unflaggable or flag-off item on the dev branch blocks propose, approve, Deploy and start", () => {
    for (const over of [{ unflaggable: { reason: "schema" } }, { flagged: false }]) {
      const state = stateWith({ status: "done" }, { status: "test", ...over });
      expect(shipsUnflagged(state.items[1])).toBe(true);
      expect(
        changeBatches(state, { op: "release-propose", items: [1], summary: "A" }, agent).error,
      ).toMatch(/#2 Item 2 can't sit behind a flag.*passes, or its merge is reverted/);
      expect(approveForDeploy(state, { at, id: "x" }).error).toMatch(/#2 Item 2/);
      state.batches = [{ id: "b1", number: 1, status: "proposed", items: [1], log: [] }];
      expect(changeBatches(state, { op: "release-approve", batch: 1 }, rigo).error).toMatch(/#2/);
      state.batches[0].status = "approved";
      expect(bindBatch(state, { id: "d1" }, undefined, { at, who: "chat-1" }).error).toMatch(/#2/);
    }
  });

  it("stops blocking once it passes, is reverted, is stashed, or hasn't merged yet", () => {
    const blocked = { unflaggable: { reason: "schema" } };
    expect(unflaggedBlockers(stateWith({ ...blocked, status: "done" }))).toEqual([]);
    expect(unflaggedBlockers(stateWith({ ...blocked, reverted: { at } }))).toEqual([]);
    expect(unflaggedBlockers(stateWith({ ...blocked, stashed: true }))).toEqual([]);
    expect(unflaggedBlockers(stateWith({ ...blocked, deployedAt: at }))).toEqual([]);
    expect(unflaggedBlockers(stateWith({ flagged: false, live: { build: "a1c5f6ae53" } }))).toEqual(
      [],
    );
    expect(unflaggedBlockers(stateWith({ ...blocked, status: "agent" }))).toEqual([]);
    expect(
      unflaggedBlockers(stateWith({ ...blocked, status: "agent", progress: { stage: "merged" } })),
    ).toHaveLength(1);
    expect(
      unflaggedBlockers(stateWith({ ...blocked, status: "done", wontDo: { reason: "x" } })),
    ).toHaveLength(1);
  });

  it("the dev thread records the release branch on an approved batch; the gate hands it to the scripts", () => {
    const state = stateWith({ status: "done" });
    state.batches = [{ id: "b1", number: 1, status: "proposed", items: [1], log: [] }];
    const cut = {
      op: "release-cut",
      batch: 1,
      branch: "release/b1-abc",
      commit: "a".repeat(40),
      from: "b".repeat(40),
      flags: ["wi_1"],
    };
    expect(changeBatches(state, cut, agent).error).toMatch(/proposed/);
    state.batches[0].status = "approved";
    expect(changeBatches(state, cut, rigo).error).toMatch(/dev thread/);
    expect(changeBatches(state, { ...cut, commit: "nope" }, agent).error).toMatch(
      /branch and commit/,
    );
    expect(changeBatches(state, cut, agent).error).toBeUndefined();
    expect(state.batches[0].release).toMatchObject({ branch: "release/b1-abc", flags: ["wi_1"] });
    expect(batchClearance({ "chat-1": state }, "b1").batch.release.commit).toBe("a".repeat(40));
  });
});

describe("staged release cut on the hub (flag 8777bf564368)", () => {
  const approved = () => ({
    items: [{ number: 88, title: "Keys" }],
    batches: [{ id: "b17", number: 17, status: "approved", items: [88], log: [] }],
  });
  const cut = {
    op: "release-cut",
    batch: "b17",
    branch: "release/b17-x",
    commit: "abcdef1234",
    flags: [],
    stages: { wi_88: "dev", bad: "off" },
  };
  const opts = { at: "2026-12-14T20:00:00.000Z", id: "c1", who: "dev", rigo: false };

  it("flag on: the batch records each flag's stage and logs what is staged", () => {
    const { batch } = changeBatches(approved(), cut, { ...opts, stagedCut: true });
    expect(batch.release.stages).toEqual({ wi_88: "dev" });
    expect(batch.log.at(-1).note).toContain("staged: wi_88 at dev");
  });

  it("flag off: stages are ignored, as before", () => {
    const { batch } = changeBatches(approved(), cut, opts);
    expect(batch.release.stages).toBeUndefined();
  });
});
