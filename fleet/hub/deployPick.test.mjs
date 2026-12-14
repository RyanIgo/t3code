import { describe, expect, it } from "vite-plus/test";

import { supersedeStale, supersededBy } from "./deployPick.mjs";
import { approveForDeploy, deployGate } from "./releaseBatches.mjs";
import { changeItems, deployMessage, emptyItems, itemsView } from "./workItems.mjs";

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
  it("the 2026-12-14 press deploys #11, not the stale #5", () => {
    const state = incident();
    const picked = approveForDeploy(state, { at, id: "x" });
    expect(picked.batch.number).toBe(11);
    expect(picked.fromProposal).toBe(true);
  });

  it("a press naming its batch deploys exactly that one", () => {
    const state = incident();
    state.batches.push(batch(12, "approved", [96]));
    expect(approveForDeploy(state, { at, id: "x", batch: "b11" }).batch.number).toBe(11);
    const other = incident();
    other.batches.push(batch(12, "approved", [96]));
    expect(approveForDeploy(other, { at, id: "x" }).batch.number).toBe(12);
  });

  it("refuses a press naming a batch that isn't waiting, instead of picking another", () => {
    const state = incident();
    const result = approveForDeploy(state, { at, id: "x", batch: "b6" });
    expect(result.error).toMatch(/#6 is used/);
    expect(approveForDeploy(incident(), { at, id: "x", batch: "zz" }).error).toMatch(
      /No release batch zz/,
    );
  });

  it("the deploy message Rigo's press sends names #11, not #5", () => {
    const state = incident();
    const result = changeItems(
      state,
      { op: "deploy-request", urgency: "now", batch: "b11" },
      { at, by: "Rigo", id: "d1" },
    );
    expect(result.error).toBeUndefined();
    expect(result.message).toContain("release batch #11 (id b11)");
    expect(result.message).not.toContain("#5");
    expect(deployMessage(result.state, result.deploy)).toContain("#106 Item 106");
  });

  it("the Deploys view's gate points at the newest waiting batch", () => {
    expect(deployGate(incident(), null).batch.number).toBe(11);
    expect(itemsView(incident()).deployGate.batchNumber).toBe(11);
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
    approveForDeploy(state, { at, id: "x" });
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
    const ctx = (by, id) => ({ at, by, id });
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
});

describe("the auditor's reproductions at b1191619c8", () => {
  const ctx = (by, id) => ({ at, by, id });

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
    const view = itemsView(state);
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
    expect(itemsView(stale.keep).deployGate.batch).toBe("b4");
    const press = changeItems(
      stale.keep,
      { op: "deploy-request", urgency: "now", batch: "b4" },
      ctx("Rigo", "d2"),
    );
    expect(press.message).toContain("release batch #4 (id b4)");
  });
});

describe("the auditor's reproduction at 630ad5ce7f", () => {
  const ctx = (by, id) => ({ at, by, id });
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

// On 2026-12-14, with nothing proposed, Deploy now made batch #19 of eight older items: #28 Done by
// hand and never tested, #61 and #63 not passed, the rest already live. Withdrawing #19 then left
// the press (deploy #44) bound to it, so the next approved batch's deploy start was refused.
describe("Deploy now takes only passed, unreleased items (flag affad1b6f500)", () => {
  const flagOn = { hubFlags: { deployPassedOnly: true } };
  const ctx = (by, id, flags = flagOn) => ({ at, by, id, ...flags });
  const card = (n, outcome) => [
    { id: `t${n}`, kind: "test", by: "agent", at, text: "check" },
    ...(outcome ? [{ id: `r${n}`, kind: "result", testId: `t${n}`, outcome, by: "Rigo", at }] : []),
  ];
  const sweep = () => ({
    version: 1,
    humanVersion: 1,
    items: [
      { ...item(28), flagged: true },
      { ...item(61), comments: card(61, "fail") },
      { ...item(63), comments: card(63, null) },
      { ...item(40), live: { build: "abc1234", at, by: "agent" }, comments: card(40, "pass") },
      { ...item(41), reverted: { at }, comments: card(41, "pass") },
      { ...item(70), comments: card(70, "pass") },
      {
        ...item(71),
        kind: "plumbing",
        check: { build: "x", what: "tests", audit: { outcome: "confirmed", at } },
      },
    ],
    batches: [],
    deploys: [],
  });

  it("flag off: the press still sweeps every Done item (the bug, kept for the flag-off path)", () => {
    const press = approveForDeploy(sweep(), { at, id: "x" });
    expect(press.batch.items).toEqual([28, 61, 63, 40, 41, 70, 71]);
  });

  it("flag on: only items a check passed, not live, not reverted", () => {
    const press = approveForDeploy(sweep(), { at, id: "x", passedOnly: true });
    expect(press.batch.items).toEqual([70, 71]);
  });

  it("flag on: with nothing passed and unreleased, the press says there is nothing to deploy", () => {
    const state = sweep();
    state.items = state.items.filter((i) => ![70, 71].includes(i.number));
    const press = changeItems(state, { op: "deploy-request", urgency: "now" }, ctx("Rigo", "p1"));
    expect(press.error).toMatch(/^Nothing to deploy/);
  });

  it("flag on: a Deploy now press through the hub makes a batch of the passed items only", () => {
    const press = changeItems(sweep(), { op: "deploy-request", urgency: "now" }, ctx("Rigo", "p1"));
    expect(press.error).toBeUndefined();
    expect(press.deploy.items).toEqual([70, 71]);
  });

  // Batch #19 withdrawn while deploy #44 still waited on it; batch #20 approved after.
  const stuck = () => ({
    version: 1,
    humanVersion: 1,
    items: [item(70), item(72)],
    batches: [batch(19, "approved", [70]), batch(20, "approved", [72])],
    deploys: [
      {
        id: "d44",
        number: 44,
        status: "requested",
        requestBatch: "b19",
        urgency: "now",
        steps: [],
        items: [70],
      },
    ],
  });
  const withdrawThenStart = (flags) => {
    const withdrawn = changeItems(
      stuck(),
      { op: "release-withdraw", batch: "b19", by: "agent" },
      { ...ctx("agent", "w1", flags), actor: "dev", owner: "dev" },
    );
    expect(withdrawn.error).toBeUndefined();
    const start = changeItems(
      withdrawn.state,
      { op: "deploy-start", batch: "b20" },
      { ...ctx("agent", "s1", flags), actor: "dev", owner: "dev" },
    );
    return { withdrawn: withdrawn.state, start };
  };

  it("flag off: the withdrawn batch's press blocks the next batch's start (the bug)", () => {
    const { start } = withdrawThenStart({});
    expect(start.error).toMatch(/batch #19/);
  });

  it("flag on: withdrawing a batch ends the press bound to it, logged; the next batch starts", () => {
    const { withdrawn, start } = withdrawThenStart(flagOn);
    expect(withdrawn.deploys[0]).toMatchObject({ status: "cancelled", finishedAt: at });
    expect(withdrawn.batches[0].log.at(-1)).toMatchObject({
      what: "deploy #44 press ended",
      note: "its batch was withdrawn",
    });
    expect(start.error).toBeUndefined();
    expect(start.state.deploys.at(-1)).toMatchObject({ status: "running", batch: "b20" });
  });
});

// The auditor's replay of d79d7b5024: a card passed on one build, a new card failed on a later
// build (back to Agent), Rigo marked it Done by hand, then Deploy now with nothing proposed.
describe("Deploy now: an older pass doesn't count after a later failed card (flag affad1b6f500)", () => {
  let n = 0;
  const step = (state, body, by = "Rigo") => {
    const result = changeItems(state, body, {
      at: `2026-12-14T23:00:${String(++n).padStart(2, "0")}.000Z`,
      by,
      id: `a${n}`,
      hubFlags: { deployPassedOnly: true },
    });
    if (result.error) throw new Error(result.error);
    return result;
  };
  const card = (state, build) =>
    step(
      state,
      { op: "comment", item: 1, kind: "test", build, preview: "http://localhost/", text: "check" },
      "agent",
    );
  const replay = () => {
    let state = step(emptyItems(), { op: "create", title: "Fix" }).state;
    const first = card(state, "aaa1111");
    state = step(first.state, {
      op: "result",
      item: 1,
      test: first.comment.id,
      outcome: "pass",
    }).state;
    const second = card(state, "bbb2222");
    state = step(second.state, {
      op: "result",
      item: 1,
      test: second.comment.id,
      outcome: "fail",
    }).state;
    expect(state.items[0].status).toBe("agent");
    return step(state, { op: "status", item: 1, status: "done" }).state;
  };

  it("the failed newer card keeps it out: Nothing to deploy", () => {
    const state = replay();
    expect(state.items[0].status).toBe("done");
    const press = changeItems(
      state,
      { op: "deploy-request", urgency: "now" },
      {
        at: "2026-12-14T23:01:00.000Z",
        by: "Rigo",
        id: "p1",
        hubFlags: { deployPassedOnly: true },
      },
    );
    expect(press.error).toMatch(/^Nothing to deploy/);
  });

  it("a newer untested card keeps it out too; a pass on the newest card lets it in", () => {
    let state = replay();
    const third = card(state, "ccc3333");
    expect(approveForDeploy(third.state, { at, id: "x", passedOnly: true }).error).toMatch(
      /^Nothing to deploy/,
    );
    state = step(third.state, {
      op: "result",
      item: 1,
      test: third.comment.id,
      outcome: "pass",
    }).state;
    expect(approveForDeploy(state, { at, id: "x", passedOnly: true }).batch.items).toEqual([1]);
  });
});

// The auditor's second replay (cc9ad95ecf): a pass recorded late on an older card covered a newer
// build that failed or was never tested. Only the newest card decides, whatever the result order.
describe("Deploy now: only the newest card decides, not when results were recorded (flag affad1b6f500)", () => {
  let n = 0;
  const step = (state, body, by = "Rigo") => {
    const result = changeItems(state, body, {
      at: `2026-12-15T00:${String(Math.floor(++n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`,
      by,
      id: `o${n}`,
      hubFlags: { deployPassedOnly: true },
    });
    if (result.error) throw new Error(result.error);
    return result;
  };
  const post = (state, build) =>
    step(
      state,
      { op: "comment", item: 1, kind: "test", build, preview: "http://localhost/", text: "check" },
      "agent",
    );
  const result = (state, test, outcome) =>
    step(state, { op: "result", item: 1, test: test.id, outcome }).state;
  const done = (state) => step(state, { op: "status", item: 1, status: "done" }).state;
  const eligible = (state) =>
    !approveForDeploy(structuredClone(state), { at, id: "x", passedOnly: true }).error;
  // Two cards posted: older on build aaa1111, newer on build bbb2222.
  const twoCards = () => {
    const created = step(emptyItems(), { op: "create", title: "Fix" }).state;
    const older = post(created, "aaa1111");
    const newer = post(older.state, "bbb2222");
    return { state: newer.state, older: older.comment, newer: newer.comment };
  };

  it("newer card failed, then a late pass on the older card: still out (the auditor's case 1)", () => {
    const { state, older, newer } = twoCards();
    const s = done(result(result(state, newer, "fail"), older, "pass"));
    expect(eligible(s)).toBe(false);
    const press = changeItems(
      s,
      { op: "deploy-request", urgency: "now" },
      {
        at: "2026-12-15T01:00:00.000Z",
        by: "Rigo",
        id: "p1",
        hubFlags: { deployPassedOnly: true },
      },
    );
    expect(press.error).toMatch(/^Nothing to deploy/);
  });

  it("newer card untested, then a pass on the older card: still out (the auditor's case 2)", () => {
    const { state, older } = twoCards();
    expect(eligible(done(result(state, older, "pass")))).toBe(false);
  });

  it("older card passed, newer card failed (the first dispute): out", () => {
    const { state, older, newer } = twoCards();
    expect(eligible(done(result(result(state, older, "pass"), newer, "fail")))).toBe(false);
  });

  it("the newest card passed: in, whatever the older card says", () => {
    const { state, older, newer } = twoCards();
    expect(eligible(done(result(result(state, newer, "pass"), older, "fail")))).toBe(true);
  });

  it("the newest card failed then passed on a retest: in", () => {
    const { state, newer } = twoCards();
    expect(eligible(done(result(result(state, newer, "fail"), newer, "pass")))).toBe(true);
  });

  it("a withdrawn newer card hands the decision back to the older card", () => {
    const { state, older, newer } = twoCards();
    const withdrawn = step(state, { op: "withdraw-test", item: 1, test: newer.id }, "agent").state;
    expect(eligible(done(result(withdrawn, older, "pass")))).toBe(true);
  });

  it("an older card replaced onto a later build becomes the newest: its own result decides", () => {
    const { state, older, newer } = twoCards();
    const passedNewer = result(state, newer, "pass");
    const replaced = step(
      passedNewer,
      {
        op: "replace-test",
        item: 1,
        test: older.id,
        build: "ccc3333",
        preview: "http://localhost/",
      },
      "agent",
    ).state;
    expect(eligible(done(replaced))).toBe(false);
    expect(eligible(done(result(replaced, older, "pass")))).toBe(true);
  });
});
