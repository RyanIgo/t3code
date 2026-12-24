// A release Rigo would see nothing in (every item plumbing, its agent check confirmed by the
// auditor) ships without his Deploy press; anything else still waits for it.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { setAutoRelease, setRollingSince } from "./deployPick.mjs";
import { needsList } from "./needs.mjs";
import { nextRelease } from "./nextRelease.mjs";
import { auditCheck, changeItems, deployMessage, planWake } from "./workItems.mjs";

const DEV = "dev-thread-0209";
const at = (minute) => `2026-12-24T10:${String(minute).padStart(2, "0")}:00.000Z`;
const plumbing = (number, over = {}) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  kind: "plumbing",
  status: "done",
  flagged: true,
  passed: { by: "agent-checked", at: at(1), build: "abc1234" },
  check: { build: "abc1234", what: "guard test passes", at: at(1), actor: DEV },
  comments: [],
  ...over,
});
const ui = (number) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "done",
  flagged: true,
  comments: [
    { id: `t${number}`, kind: "test", by: "agent", at: at(0), text: "Look" },
    {
      id: `r${number}`,
      kind: "result",
      by: "Rigo",
      at: at(1),
      testId: `t${number}`,
      outcome: "pass",
    },
  ],
});
const state = (items) => ({
  version: 5,
  humanVersion: 1,
  toldVersion: 5,
  agentSeen: 5,
  items,
  batches: [],
  deploys: [],
});
let next = 0;
const confirm = (current, number) => {
  const result = auditCheck(
    current,
    { item: number, outcome: "confirm", text: "Re-ran the guard test: 12 pass" },
    { at: at(10 + (next += 1)), id: `a${next}`, auditor: "auditor-thread" },
  );
  if (result.error) throw new Error(result.error);
  return result.state;
};

beforeEach(() => {
  next = 0;
  setRollingSince(at(0));
  setAutoRelease(true);
});
afterEach(() => setAutoRelease(false));

describe("a release with nothing for Rigo to see", () => {
  it("ships by itself once the auditor confirms its last item", () => {
    let current = confirm(state([plumbing(301), plumbing(302)]), 301);
    expect(current.deploys).toEqual([]);
    current = confirm(current, 302);
    const [deploy] = current.deploys;
    expect(deploy).toMatchObject({ status: "requested", requestedBy: "hub", auto: true });
    expect(deploy.items).toEqual([301, 302]);
    const batch = current.batches.find((entry) => entry.id === deploy.requestBatch);
    expect(batch).toMatchObject({ status: "approved", decidedBy: "hub", auto: true });
    expect(deployMessage(current, deploy)).toContain("ships by itself");
    expect(deployMessage(current, deploy)).not.toContain("Rigo pressed");
  });

  it("wakes the dev thread with the release, and asks nothing of Rigo", () => {
    const current = confirm(confirm(state([plumbing(301), plumbing(302)]), 301), 302);
    const woken = planWake(structuredClone(current), DEV, at(30));
    expect(woken?.wake?.text).toContain("ships by itself");
    const { needs } = needsList({ [DEV]: current }, new Map(), Date.parse(at(31)));
    expect(needs.filter((need) => need.batch || need.deploy)).toEqual([]);
  });

  it("puts nothing on Needs you when it goes live", () => {
    let current = confirm(state([plumbing(301)]), 301);
    const run = (body) => {
      const result = changeItems(current, body, {
        at: at(40 + (next += 1)),
        by: "agent",
        id: `d${next}`,
        actor: DEV,
        owner: DEV,
      });
      if (result.error) throw new Error(result.error);
      current = result.state;
    };
    const batch = current.batches[0];
    run({ op: "deploy-start", text: "cut", batch: batch.id });
    run({ op: "deploy-done", text: "hub live" });
    expect(current.deploys[0]).toMatchObject({ status: "done", auto: true });
    expect(current.deploys[0].notice).toBeUndefined();
  });

  it("waits for Rigo's press when one item is ui", () => {
    const current = confirm(state([plumbing(301), ui(302)]), 301);
    expect(current.deploys).toEqual([]);
    expect(nextRelease(current)).toMatchObject({ items: [301, 302], auto: false });
  });

  it("waits while a plumbing item's check isn't confirmed by the auditor yet", () => {
    const current = state([plumbing(301)]);
    expect(nextRelease(current)).toMatchObject({ items: [301], auto: false });
    const result = changeItems(
      current,
      { op: "note", item: 301, text: "x" },
      { at: at(20), by: "agent", id: "n1", actor: DEV, owner: DEV },
    );
    expect(result.state?.deploys ?? []).toEqual([]);
  });

  it("waits for Rigo's press on an item that can't sit behind a flag", () => {
    const current = confirm(state([plumbing(301, { flagged: false })]), 301);
    expect(current.deploys).toEqual([]);
  });

  it("does nothing with the flag off", () => {
    setAutoRelease(false);
    const current = confirm(state([plumbing(301)]), 301);
    expect(current.deploys).toEqual([]);
    expect(nextRelease(current).auto).toBe(false);
  });
});
