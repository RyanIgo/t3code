import { describe, expect, it } from "vite-plus/test";

import { deployPickOn, supersedeStale, supersededBy } from "./deployPick.mjs";
import { approveForDeploy, deployGate } from "./releaseBatches.mjs";
import { changeItems, deployMessage, itemsView } from "./workItems.mjs";

// on 2026-12-14 Rigo approved batch #11 and pressed Deploy now; the press reached the hub
// before the approval, and the deploy message named batch #5 (approved 2026-12-10, never used,
// its only item #95 already shipped in batch #6).
const at = "2026-12-14T14:23:51.543Z";
const batch = (number, status, items, over = {}) => ({
  id: `b${number}`,
  number,
  status,
  items,
  notPassed: [],
  deploy: null,
  log: [],
  ...over,
});
const item = (number) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "done",
  comments: [],
});
// The chat the moment Rigo pressed: #5 approved and left behind, #6 shipped #95, #11 still a proposal.
const incident = () => ({
  version: 1,
  humanVersion: 1,
  items: [{ ...item(95), deployedAt: "2026-12-10T22:27:50.124Z" }, item(96), item(106)],
  batches: [
    batch(5, "approved", [95]),
    batch(6, "used", [95, 96], { deploy: "d33" }),
    batch(11, "proposed", [106]),
  ],
  deploys: [],
});

describe("#110: Deploy names the batch it was pressed for", () => {
  it("is on in preview, on live only once a batch turns the flag on, and overridable", () => {
    expect(deployPickOn({ environment: "preview" })).toBe(true);
    expect(deployPickOn({ environment: "live", flags: { flags: {} } })).toBe(false);
    const flags = (stage) => ({ flags: { "9568ff44b804": { stage } } });
    expect(deployPickOn({ environment: "live", flags: flags("dev") })).toBe(false);
    expect(deployPickOn({ environment: "live", flags: flags("everyone") })).toBe(true);
    expect(deployPickOn({ environment: "preview", override: "off" })).toBe(false);
  });

  it("the 2026-12-14 press: flag off reproduces batch #5; flag on deploys #11", () => {
    const old = approveForDeploy(structuredClone(incident()), { at, id: "x" });
    expect(old.batch.number).toBe(5); // the bug, kept for the flag-off path
    const state = incident();
    const picked = approveForDeploy(state, { at, id: "x", pick: true });
    expect(picked.batch.number).toBe(11);
    expect(picked.fromProposal).toBe(true);
  });

  it("a press naming its batch deploys exactly that one", () => {
    const state = incident();
    state.batches.push(batch(12, "approved", [96]));
    expect(approveForDeploy(state, { at, id: "x", pick: true, batch: "b11" }).batch.number).toBe(
      11,
    );
    const other = incident();
    other.batches.push(batch(12, "approved", [96]));
    expect(approveForDeploy(other, { at, id: "x", pick: true }).batch.number).toBe(12);
  });

  it("refuses a press naming a batch that isn't waiting, instead of picking another", () => {
    const state = incident();
    const result = approveForDeploy(state, { at, id: "x", pick: true, batch: "b6" });
    expect(result.error).toMatch(/#6 is used/);
    expect(approveForDeploy(incident(), { at, id: "x", pick: true, batch: "zz" }).error).toMatch(
      /No release batch zz/,
    );
  });

  it("the deploy message Rigo's press sends names #11, not #5", () => {
    const state = incident();
    const result = changeItems(
      state,
      { op: "deploy-request", urgency: "now", batch: "b11" },
      { at, by: "Rigo", id: "d1", deployPick: true },
    );
    expect(result.error).toBeUndefined();
    expect(result.message).toContain("release batch #11 (id b11)");
    expect(result.message).not.toContain("#5");
    expect(deployMessage(result.state, result.deploy)).toContain("#106 Item 106");
  });

  it("the Deploys view's gate points at the newest waiting batch", () => {
    expect(deployGate(incident(), null, { pick: true }).batch.number).toBe(11);
    expect(itemsView(incident(), { deployPick: true }).deployGate.batchNumber).toBe(11);
  });
});

describe("#110: an approved batch whose items went out later closes as superseded", () => {
  it("closes #5 (its #95 went out in #6), not a batch with work still to ship", () => {
    const state = incident();
    state.batches.push(batch(7, "approved", [96, 106]));
    expect(supersededBy(state, state.batches[0]).number).toBe(6);
    expect(supersededBy(state, state.batches[3])).toBeNull();
    const closed = supersedeStale(state, { at, who: "rigo" });
    expect(closed.map((b) => b.number)).toEqual([5]);
    expect(state.batches[0]).toMatchObject({ status: "superseded", supersededBy: "b6" });
    expect(state.batches[0].log.at(-1)).toMatchObject({ what: "superseded" });
  });

  it("a press closes the stale batch on the way", () => {
    const state = incident();
    approveForDeploy(state, { at, id: "x", pick: true });
    expect(state.batches[0].status).toBe("superseded");
  });

  it("a finished deploy closes an older approved batch it carried everything of", () => {
    let state = {
      version: 1,
      humanVersion: 1,
      items: [item(95), item(96)],
      batches: [batch(5, "approved", [95]), batch(6, "approved", [95, 96])],
      deploys: [],
    };
    const ctx = (by, id) => ({ at, by, id, deployPick: true });
    const run = (body, by, id) => {
      const result = changeItems(state, body, ctx(by, id));
      if (result.error) throw new Error(result.error);
      state = result.state;
    };
    run({ op: "deploy-start", batch: "b6" }, "agent", "d1");
    expect(state.batches[0].status).toBe("approved");
    run({ op: "deploy-done", text: "live" }, "agent", "d2");
    expect(state.batches[1].status).toBe("used");
    expect(state.batches[0].status).toBe("superseded");
  });

  it("flag off: nothing closes", () => {
    const state = incident();
    approveForDeploy(state, { at, id: "x" });
    expect(state.batches[0].status).toBe("approved");
  });
});

describe("the auditor's reproductions at b1191619c8", () => {
  const ctx = (by, id) => ({ at, by, id, deployPick: true });

  it("a press for #11 stays bound to #11: withdrawn before start, the start refuses (no #4)", () => {
    let state = {
      version: 1,
      humanVersion: 1,
      items: [item(4), item(106)],
      batches: [batch(4, "approved", [4]), batch(11, "proposed", [106])],
      deploys: [],
    };
    const press = changeItems(
      state,
      { op: "deploy-request", urgency: "now", batch: "b11" },
      ctx("Rigo", "d1"),
    );
    expect(press.deploy.requestBatch).toBe("b11");
    state = changeItems(
      press.state,
      { op: "release-withdraw", batch: "b11" },
      ctx("Rigo", "w1"),
    ).state;
    expect(state.batches[1].status).toBe("withdrawn");
    const start = changeItems(state, { op: "deploy-start" }, ctx("agent", "s1"));
    expect(start.error).toMatch(/b11/);
    // Flag off keeps the old fallback (the reproduction): it starts #4.
    const old = changeItems(state, { op: "deploy-start" }, { at, by: "agent", id: "s2" });
    expect(old.state.deploys.at(-1).batch).toBe("b4");
  });

  it("#4 approved, #5 stale, #6 used: gate, view and press agree on #4; a refused #5 is kept closed", () => {
    const state = {
      version: 1,
      humanVersion: 1,
      items: [item(4), { ...item(95), deployedAt: "2026-12-10T22:27:50.124Z" }, item(96)],
      batches: [
        batch(4, "approved", [4]),
        batch(5, "approved", [95]),
        batch(6, "used", [95, 96], { deploy: "d33" }),
      ],
      deploys: [],
    };
    const view = itemsView(state, { deployPick: true });
    expect(view.deployGate.batch).toBe("b4");
    expect(view.batches.find((b) => b.number === 5).status).toBe("superseded");
    // An old page still naming #5: refused, but the hub keeps #5 closed so a reload won't offer it.
    const stale = changeItems(
      state,
      { op: "deploy-request", urgency: "now", batch: "b5" },
      ctx("Rigo", "d1"),
    );
    expect(stale.error).toMatch(/#5 is superseded/);
    expect(stale.keep.batches[1].status).toBe("superseded");
    expect(stale.keep.deploys).toEqual([]);
    expect(itemsView(stale.keep, { deployPick: true }).deployGate.batch).toBe("b4");
    const press = changeItems(
      stale.keep,
      { op: "deploy-request", urgency: "now", batch: "b4" },
      ctx("Rigo", "d2"),
    );
    expect(press.message).toContain("release batch #4 (id b4)");
  });
});

describe("the auditor's reproduction at 630ad5ce7f", () => {
  const ctx = (by, id) => ({ at, by, id, deployPick: true });
  const asked = () => {
    const state = {
      version: 1,
      humanVersion: 1,
      items: [item(4), item(106)],
      batches: [batch(4, "approved", [4]), batch(11, "proposed", [106])],
      deploys: [],
    };
    return changeItems(
      state,
      { op: "deploy-request", urgency: "now", batch: "b11" },
      ctx("Rigo", "d1"),
    ).state;
  };

  it("a start naming #4 can't override Rigo's Deploy now for #11; naming #11 starts it", () => {
    const state = asked();
    const other = changeItems(state, { op: "deploy-start", batch: "b4" }, ctx("agent", "s1"));
    expect(other.error).toMatch(/batch #11 \(id b11\)/);
    expect(
      changeItems(state, { op: "deploy-start", batch: "4" }, ctx("agent", "s2")).error,
    ).toMatch(/#11/);
    const own = changeItems(state, { op: "deploy-start", batch: "b11" }, ctx("agent", "s3"));
    expect(own.state.deploys.at(-1)).toMatchObject({ status: "running", batch: "b11" });
    expect(
      changeItems(state, { op: "deploy-start" }, ctx("agent", "s4")).state.deploys.at(-1).batch,
    ).toBe("b11");
  });

  it("a release helper handed #4 can't start it while the request is for #11", () => {
    const state = asked();
    state.batches[0].releaseHelper = { thread: "thread:release-helper-04", at, by: "dev" };
    state.batches[0].release = { branch: "release/b4", commit: "abcdef1" };
    const start = changeItems(
      state,
      { op: "deploy-start", batch: "b4" },
      {
        ...ctx("agent", "s1"),
        actor: "thread:release-helper-04",
        owner: "thread:dev-thread-0001",
      },
    );
    expect(start.error).toMatch(/batch #11 \(id b11\)/);
  });

  it("once Rigo cancels the request, a start may name another approved batch", () => {
    const cancelled = changeItems(asked(), { op: "deploy-cancel" }, ctx("Rigo", "c1")).state;
    const start = changeItems(cancelled, { op: "deploy-start", batch: "b4" }, ctx("agent", "s1"));
    expect(start.state.deploys.at(-1)).toMatchObject({ status: "running", batch: "b4" });
  });
});
