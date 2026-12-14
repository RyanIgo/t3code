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
