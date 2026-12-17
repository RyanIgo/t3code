// A deploy that's live never grays out Deploy: a press while one runs queues and starts by
// itself, and machine installs carry on after the release is done.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { batchCleared } from "../skills/dev-desk/guardHook.mjs";
import {
  followUpInstallOk,
  markInstalled,
  setDeployNext,
  setRollingSince,
  waitsForInstall,
} from "./deployPick.mjs";
import { pressNext, pressRelease } from "./fixtures/releases.mjs";
import { batchClearance, releaseHandoffs } from "./releaseBatches.mjs";
import { changeItems, itemsView, planWake, wakeDue } from "./workItems.mjs";

const DEV = "dev-thread-0188";
const at = (minute) => `2026-12-16T16:${String(minute).padStart(2, "0")}:00.000Z`;
const passed = (number) => ({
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
/** A deploy is shipping item 187 while item 190 has passed and waits. */
const running = (over = {}) => ({
  version: 10,
  humanVersion: 1,
  toldVersion: 10,
  agentSeen: 10,
  items: [passed(187), passed(190)],
  batches: [batch(48, "approved", [187], { deploy: "d48", rolling: true })],
  deploys: [
    {
      id: "d48",
      number: 48,
      urgency: "now",
      status: "running",
      batch: "b48",
      requestBatch: "b48",
      requestedAt: at(2),
      startedAt: at(3),
      finishedAt: null,
      toldAt: at(2),
      steps: [],
      items: [187],
      prs: [],
      summary: null,
      version: 2,
    },
  ],
  ...over,
});
let next = 0;
const change = (state, body, by = "Rigo", over = {}) =>
  changeItems(state, body, {
    at: at(10 + (next += 1)),
    by,
    id: `x${next}`,
    actor: DEV,
    owner: DEV,
    ...over,
  });
const ok = (...args) => {
  const result = change(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const press = (state = running()) => change(state, pressNext(state));
const deploys = (state) => state.deploys.map((d) => [d.number, d.status]);

beforeEach(() => {
  next = 0;
  setDeployNext(true);
  setRollingSince(at(0));
});
afterEach(() => {
  setDeployNext(false);
  setRollingSince(null);
});

describe("Deploy next", () => {
  it("queues the press while a deploy runs, and tells the agent nothing yet", () => {
    const result = press();
    expect(result.error).toBeUndefined();
    expect(result.message).toBeNull();
    expect(deploys(result.state)).toEqual([
      [48, "running"],
      [49, "queued"],
    ]);
    const queued = result.state.batches.at(-1);
    expect(queued).toMatchObject({ status: "approved", items: [190], decidedBy: "rigo" });
    expect(wakeDue(result.state, Date.parse(at(59)))).not.toBe("deploy");
  });

  it.each([
    ["deploy-done", "is live"],
    ["deploy-failed", "failed"],
    ["deploy-rollback", "failed"],
  ])("starts by itself after %s, waking the dev thread with exactly its batch", (op, said) => {
    const ended = ok(press().state, { op, text: "ended" }, "agent");
    expect(ended.deploys.at(-1).status).toBe("requested");
    expect(wakeDue(ended, Date.parse(at(59)))).toBe("deploy");
    const { wake } = planWake(ended, DEV, at(59));
    expect(wake.text).toContain("release 49");
    expect(wake.text).toContain(`release 48 ran. That one ${said}`);
    const started = ok(ended, { op: "deploy-start", batch: "49" }, "agent");
    expect(started.deploys.at(-1)).toMatchObject({ status: "running", items: [190] });
  });

  it("undo takes the press back: his own batch is withdrawn, a proposal waits for him again", () => {
    const own = ok(press().state, { op: "deploy-cancel" });
    expect(deploys(own)).toEqual([
      [48, "running"],
      [49, "cancelled"],
    ]);
    expect(own.batches.at(-1).status).toBe("withdrawn");
    const state = running();
    state.batches.push(batch(49, "proposed", [190]));
    const back = ok(ok(state, pressRelease(state, 49)), { op: "deploy-cancel" });
    expect(back.batches.at(-1).status).toBe("proposed");
    expect(ok(back, { op: "deploy-done", text: "live" }, "agent").deploys.at(-1).status).toBe(
      "cancelled",
    );
  });

  it("never queues a second one, and a running deploy can't be undone", () => {
    const state = press().state;
    state.items.push(passed(191));
    expect(press(state).error).toMatch(/Release 49 already goes next/);
    expect(change(running(), { op: "deploy-cancel" }).error).toMatch(/hasn't started/);
  });

  it("a withdrawn batch takes its queued press with it", () => {
    const gone = ok(press().state, { op: "release-withdraw", batch: "49" }, "agent");
    expect(gone.deploys.at(-1).status).toBe("cancelled");
  });

  it("flag off: a press while a deploy runs is refused", () => {
    setDeployNext(false);
    expect(press().error).toMatch(/Release 48 starts first/);
  });
});

describe("what must stay", () => {
  it("two releases never run at once: no start, script, helper or guard clears the queued batch", () => {
    const state = press().state;
    state.batches.at(-1).releaseHelper = { thread: "release-helper-1" };
    expect(change(state, { op: "deploy-start", batch: "49" }, "agent").error).toMatch(
      /Release 48 is still running/,
    );
    expect(batchClearance({ [DEV]: state }, "b48").ok).toBe(true);
    expect(batchClearance({ [DEV]: state }, state.batches.at(-1).id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/#48 is still running/),
    });
    expect(releaseHandoffs({ [DEV]: state }, "release-helper-1")[0].usable).toBe(false);
    expect(batchCleared(itemsView(state), "49")).toBeNull();
    expect(batchCleared(itemsView(state), "48").number).toBe(48);
    // Once the first is done, the queued one clears.
    const ended = ok(state, { op: "deploy-done", text: "live" }, "agent");
    expect(batchClearance({ [DEV]: ended }, ended.batches.at(-1).id).ok).toBe(true);
  });

  it("only Rigo queues or undoes, and never unpassed work", () => {
    expect(change(running(), pressNext(running()), "agent").error).toMatch(/Only Rigo/);
    expect(change(press().state, { op: "deploy-cancel" }, "agent").error).toMatch(/Only Rigo/);
    const unpassed = running();
    unpassed.items.push({ ...passed(163), status: "test", comments: [] });
    unpassed.batches.push(batch(49, "proposed", [163]));
    expect(change(unpassed, pressRelease(unpassed, 49)).error).toMatch(/#163 hasn't passed/);
    const nothing = running({ items: [passed(187)] });
    expect(press(nothing).error).toMatch(/Nothing has passed yet/);
  });

  it("a critical change still waits for his go-ahead, with a batch queued behind it", () => {
    const rules = { role: "dev" };
    const held = ok(press().state, { op: "deploy-wait", text: "a migration", item: 187 }, "agent");
    const refused = change(held, { op: "deploy-done", text: "live" }, "agent", rules);
    expect(refused.error).toMatch(/go-ahead/);
    expect(held.deploys.at(-1).status).toBe("queued");
  });
});

describe("Waiting to go out", () => {
  it("leaves out what the running deploy ships, and brings it back if that fails", () => {
    expect(itemsView(running()).releaseReady).toEqual([190]);
    expect(itemsView(running()).deployGate.batch).toBeNull();
    const live = ok(running(), { op: "deploy-done", text: "live" }, "agent");
    expect(itemsView(live).releaseReady).toEqual([190]);
    const failed = ok(running(), { op: "deploy-failed", text: "no" }, "agent");
    expect(itemsView(failed).releaseReady).toEqual([187, 190]);
  });
});

describe("done when the hub is live", () => {
  const machines = ["BB-Igo", "admins-Mac-mini.local"];
  const done = (later, over = {}) =>
    change(running(), { op: "deploy-done", text: "live", later }, "agent", { machines, ...over });

  it("ends the deploy with the busy machine as a follow-up, then installed", () => {
    const { state } = done(["bb-igo"]);
    expect(state.deploys[0]).toMatchObject({
      status: "done",
      followUps: [{ machine: "BB-Igo", installedAt: null }],
    });
    expect(state.items[0].deployedAt).toBeTruthy();
    const all = { [DEV]: state };
    expect(waitsForInstall(all, "BB-Igo")).toBe(true);
    expect(waitsForInstall(all, "admins-Mac-mini.local")).toBe(false);
    markInstalled(all, "BB-Igo", at(50));
    expect(itemsView(state).deploys[0].followUps[0].installedAt).toBe(at(50));
    expect(waitsForInstall(all, "BB-Igo")).toBe(false);
  });

  it("refuses a machine the hub doesn't know, and --later with the flag off", () => {
    expect(done(["BB-Ego"]).error).toMatch(/No machine BB-Ego/);
    setDeployNext(false);
    expect(done(["BB-Igo"]).error).toMatch(/doesn't take --later yet/);
  });

  it("the used batch clears only the waiting machines' installs, for its own chats", () => {
    const all = { [DEV]: done(["BB-Igo"]).state };
    const may = (over) =>
      followUpInstallOk(all, { batchId: "b48", machines: ["BB-Igo"], sender: DEV, ...over });
    expect(may({})).toBe(true);
    expect(may({ sender: "another-chat" })).toBe(false);
    expect(may({ sender: null })).toBe(false);
    expect(may({ machines: ["BB-Igo", "admins-Mac-mini.local"] })).toBe(false);
    expect(may({ machines: [] })).toBe(false);
    markInstalled(all, "BB-Igo", at(50));
    expect(may({})).toBe(false);
  });
});
