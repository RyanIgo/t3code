// A plumbing item passes on its dev thread's recorded check; the auditor looks afterwards.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { auditContext, auditTarget, awaitingAuditList } from "./accountability.mjs";
import { chatCrew } from "./chatCrew.mjs";
import { setRollingSince } from "./deployPick.mjs";
import { pressNext } from "./fixtures/releases.mjs";
import { nextRelease } from "./nextRelease.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { auditCheck, emptyItems, itemsView, resettleAll } from "./workItems.mjs";

const DEV = "dev-thread-1";
const HELPER = "helper-chat-9";
const AUDITOR = "auditor-chat-5";
const at = (time) => `2026-12-17T${time}.000Z`;
const run = (state, body, time, by = "agent", actor = DEV) =>
  changeItems(state, body, { at: at(time), by, id: `x${time}`, actor, owner: DEV });
const step = (...args) => {
  const result = run(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const audit = (state, outcome, time, text = "re-ran it") => {
  const result = auditCheck(
    state,
    { item: 1, outcome, text, build: state.items[0].check.build },
    { at: at(time), id: `a${time}`, auditor: AUDITOR, rules: true, handoffs: true },
  );
  if (result.error) throw new Error(result.error);
  return result.state;
};
const verifyBody = {
  op: "verify",
  item: 1,
  text: "guard refuses a push without a batch",
  result: "$ npx vp test run fleet → 650 passed",
  build: "abc1234",
};
const plumbing = () => {
  const state = step(emptyItems(), { op: "create", title: "Guard" }, "09:00:00", "Rigo");
  return step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
};
const checked = () => step(plumbing(), verifyBody, "09:02:00");
/** #1 checked while the auditor still had to confirm it, as such a check is stored. */
const checkedBefore = () => {
  const state = structuredClone(checked());
  state.items[0].status = "agent";
  delete state.items[0].passed;
  return state;
};
const restart = (state) => {
  const all = { [DEV]: structuredClone(state) };
  return { changed: resettleAll(all), state: all[DEV] };
};
const viewOf = (state) => itemsView(state).items[0];
const pressed = (state) => step(state, pressNext(state), "10:00:00", "Rigo");
const cut = (state) =>
  step(
    state,
    { op: "release-cut", batch: state.batches[0].id, branch: "release/1", commit: "feed1234" },
    "10:05:00",
  );
const started = (state) => step(state, { op: "deploy-start", batch: "1" }, "10:20:00");

beforeEach(() => {
  setRollingSince(at("00:00:00"));
});
afterEach(() => {
  setRollingSince(null);
});

describe("items verify passes a plumbing item", () => {
  it("passes it at once and it joins the open release", () => {
    const state = checked();
    expect(state.items[0]).toMatchObject({
      status: "done",
      passed: { by: "agent-checked", build: "abc1234" },
    });
    expect(viewOf(state)).toMatchObject({ passed: true, summary: { audit: "checked" } });
    expect(nextRelease(state)).toMatchObject({ items: [1], blocked: [] });
    expect(state.items[0].comments.at(-1).text).toContain("Passed on this check.");
  });

  it("still refuses a helper, Rigo, a ui item, and a check with no result or build", () => {
    const state = plumbing();
    expect(run(state, verifyBody, "09:02:00", "agent", HELPER).error).toMatch(/helper never/);
    expect(run(state, verifyBody, "09:02:00", "Rigo").error).toMatch(/dev thread records/);
    expect(run(state, { ...verifyBody, result: "" }, "09:02:00").error).toMatch(/--result/);
    expect(run(state, { ...verifyBody, build: "" }, "09:02:00").error).toMatch(/--build/);
    const ui = step(emptyItems(), { op: "create", title: "Screen" }, "09:00:00", "Rigo");
    expect(run(ui, verifyBody, "09:02:00").error).toMatch(/ui item/);
  });

  it("never passes over what is open for Rigo: it passes once his question is answered", () => {
    let state = step(
      plumbing(),
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which repos?",
        options: ["All: every repo", "One: only this repo"],
        rec: "All",
        changes: "Where the guard runs",
      },
      "09:01:30",
    );
    state = step(state, verifyBody, "09:02:00");
    expect(viewOf(state)).toMatchObject({ passed: false, summary: { audit: "held" } });
    const question = state.items[0].comments.find((c) => c.kind === "question");
    state = step(
      state,
      { op: "answer", item: 1, question: question.id, answer: "All" },
      "09:03:00",
      "Rigo",
    );
    expect(viewOf(state)).toMatchObject({ passed: true, summary: { audit: "checked" } });
  });

  it("never passes over a test card Rigo failed", () => {
    let state = step(emptyItems(), { op: "create", title: "Screen" }, "09:00:00", "Rigo");
    const card = {
      op: "comment",
      item: 1,
      kind: "test",
      text: "Open it",
      pass: "It opens",
      build: "abc1234",
      preview: "https://zbook.tail0392d7.ts.net:8740/x",
    };
    state = step(state, card, "09:00:10");
    const test = state.items[0].comments.at(-1).id;
    state = step(state, { op: "result", item: 1, test, outcome: "fail" }, "09:00:20", "Rigo");
    state = step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
    state = step(state, verifyBody, "09:02:00");
    expect(viewOf(state)).toMatchObject({ passed: false, summary: { audit: "held" } });
    expect(nextRelease(state).items).toEqual([]);
  });

  it("lets a later Decided scope change retire a failed card, and keeps the item passed", () => {
    let state = step(emptyItems(), { op: "create", title: "Screen" }, "09:00:00", "Rigo");
    const card = {
      op: "comment",
      item: 1,
      kind: "test",
      text: "Open it",
      pass: "It opens",
      build: "abc1234",
      preview: "https://zbook.tail0392d7.ts.net:8740/x",
    };
    state = step(state, card, "09:00:10");
    const test = state.items[0].comments.at(-1).id;
    state = step(state, { op: "result", item: 1, test, outcome: "fail" }, "09:00:20", "Rigo");
    state = step(state, { op: "decided", item: 1, text: "No screen: a rule only" }, "09:00:30");
    state = step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
    state = step(state, verifyBody, "09:02:00");
    expect(viewOf(state)).toMatchObject({ passed: true });
    state = audit(state, "confirm", "09:30:00");
    state = restart(state).state;
    expect(viewOf(state)).toMatchObject({ passed: true });
    expect(state.items[0].comments.some((c) => c.kind === "result" && c.outcome === "fail")).toBe(
      true,
    );
  });

  it("takes a check of a newer build until the auditor has ruled", () => {
    const state = step(checked(), { ...verifyBody, build: "def5678" }, "09:10:00");
    expect(state.items[0].passed.build).toBe("def5678");
    expect(run(audit(state, "confirm", "09:30:00"), verifyBody, "09:40:00").error).toMatch(
      /already passed/,
    );
  });
});

describe("checks recorded while the auditor still had to confirm them", () => {
  it("count as passed at the hub's start, with nobody running verify again", () => {
    // Recorded before the rolling release too: it passes only now, so it still joins.
    setRollingSince(at("09:30:00"));
    const { changed, state } = restart(checkedBefore());
    expect(changed).toBe(1);
    expect(viewOf(state)).toMatchObject({ status: "done", passed: true });
    expect(nextRelease(state)).toMatchObject({ items: [1], earlier: [] });
    expect(awaitingAuditList({ workItems: { [DEV]: state } })).toHaveLength(1);
    expect(restart(state).changed).toBe(0);
  });

  it("don't count when the auditor disputed them or Rigo commented since", () => {
    const disputed = restart(audit(checkedBefore(), "dispute", "09:20:00"));
    expect(disputed.changed).toBe(0);
    expect(viewOf(disputed.state)).toMatchObject({ passed: false, summary: { audit: "disputed" } });

    const commented = checkedBefore();
    commented.items[0].comments.push({
      id: "c1",
      kind: "note",
      by: "Rigo",
      at: at("09:20:00"),
      text: "still wakes twice",
    });
    const after = restart(commented);
    expect(after.changed).toBe(1);
    expect(viewOf(after.state)).toMatchObject({ passed: false, summary: { audit: "reopened" } });
  });
});

describe("the auditor afterwards", () => {
  it("still finds a passed item on every list it works from", () => {
    const doc = { workItems: { [DEV]: checked() } };
    expect(auditContext(doc, { nowMs: Date.parse(at("10:00:00")) }).awaitingAudit).toHaveLength(1);
    expect(auditTarget(doc, { number: 1 })).toEqual({ threadId: DEV });
    const threads = new Map();
    const crew = chatCrew({
      threadId: DEV,
      state: doc.workItems[DEV],
      threads,
      auditor: AUDITOR,
      nowMs: Date.parse(at("10:00:00")),
    });
    expect(JSON.stringify(crew)).toContain("Checking #1");
  });

  it("confirm is only recorded: no second pass, no wake", () => {
    const state = audit(checked(), "confirm", "09:30:00");
    expect(state.items[0]).toMatchObject({ status: "done", passed: { by: "agent-checked" } });
    expect(viewOf(state).summary.audit).toBe("confirmed");
    expect(state.phoneWakes ?? []).toEqual([]);
    expect(nextRelease(state).items).toEqual([1]);
    expect(awaitingAuditList({ workItems: { [DEV]: state } })).toEqual([]);
  });

  it("dispute before the cut reopens it, wakes its dev thread and takes it out", () => {
    const open = audit(checked(), "dispute", "09:30:00", "fails at head");
    expect(open.items[0].status).toBe("agent");
    expect(open.items[0].passed).toBeUndefined();
    expect(open.phoneWakes.at(-1)).toMatchObject({ kind: "audit-dispute" });
    expect(open.phoneWakes.at(-1).text).toContain("fails at head");
    expect(nextRelease(open).items).toEqual([]);

    const state = audit(pressed(checked()), "dispute", "10:10:00");
    expect(state.batches[0].status).toBe("withdrawn");
    expect(state.deploys[0].status).toBe("cancelled");
    // Fixed and checked again, it joins the next one.
    const again = step(state, { ...verifyBody, build: "def5678" }, "10:30:00");
    expect(nextRelease(again).items).toEqual([1]);
  });

  it("dispute after the cut reopens it and leaves that release to ship", () => {
    let state = audit(cut(pressed(checked())), "dispute", "10:10:00");
    expect(state.items[0].status).toBe("agent");
    expect(state.batches[0]).toMatchObject({ status: "approved", items: [1] });
    expect(state.phoneWakes.at(-1).text).toContain("Release 1 was already cut with it");
    state = started(state);
    expect(state.deploys[0].status).toBe("running");
    state = step(state, { op: "deploy-done", text: "live" }, "10:30:00");
    expect(state.batches[0].status).toBe("used");
    expect(state.items[0]).toMatchObject({ status: "agent", deployedAt: at("10:30:00") });
  });

  it("dispute after the cut doesn't hold that release for an item with no flag either", () => {
    let state = step(plumbing(), { op: "flag", item: 1, none: "a migration" }, "09:01:30");
    state = step(state, { op: "progress", item: 1, stage: "merged", text: "x" }, "09:01:40");
    state = step(state, verifyBody, "09:02:00");
    state = audit(cut(pressed(state)), "dispute", "10:10:00");
    expect(started(state).deploys[0].status).toBe("running");
  });

  it("dispute once live reopens it as follow-up work and leaves the deploy as it was", () => {
    const live = step(
      started(cut(pressed(checked()))),
      { op: "deploy-done", text: "live" },
      "10:30:00",
    );
    const state = audit(live, "dispute", "11:00:00");
    expect(state.items[0]).toMatchObject({ status: "agent", deployedAt: at("10:30:00") });
    expect(state.deploys).toEqual(live.deploys);
    expect(state.batches).toEqual(live.batches);
    expect(state.phoneWakes.at(-1).text).toContain("already live");
  });

  it("says why a sent-back item with no flag blocks the next release", () => {
    let state = step(plumbing(), { op: "flag", item: 1, none: "a migration" }, "09:01:30");
    state = step(state, { op: "progress", item: 1, stage: "merged", text: "x" }, "09:01:40");
    expect(nextRelease(state).blocked[0].why).toBe("still needs its agent's check");
    state = audit(step(state, verifyBody, "09:02:00"), "dispute", "09:30:00");
    expect(nextRelease(state).blocked[0].why).toMatch(/sent back by the auditor/);
  });
});

describe("Rigo reopens a passed item", () => {
  it("by commenting, and it stays open until a new check", () => {
    let state = step(
      checked(),
      { op: "comment", item: 1, kind: "note", text: "still wakes twice" },
      "10:00:00",
      "Rigo",
    );
    expect(viewOf(state)).toMatchObject({
      status: "agent",
      passed: false,
      summary: { audit: "reopened" },
    });
    expect(nextRelease(state).items).toEqual([]);
    expect(awaitingAuditList({ workItems: { [DEV]: state } })).toEqual([]);
    state = step(state, { op: "comment", item: 1, kind: "note", text: "On it" }, "10:05:00");
    expect(restart(state).state.items[0].status).toBe("agent");
    state = step(state, { ...verifyBody, build: "def5678" }, "10:30:00");
    expect(viewOf(state).summary.audit).toBe("checked");
  });

  it("by moving it, and a later note doesn't pass it again", () => {
    let state = step(checked(), { op: "status", item: 1, status: "agent" }, "10:00:00", "Rigo");
    state = step(state, { op: "comment", item: 1, kind: "note", text: "On it" }, "10:05:00");
    expect(viewOf(state)).toMatchObject({ status: "agent", summary: { audit: "reopened" } });
    expect(restart(state).changed).toBe(0);
  });
});
