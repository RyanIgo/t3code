// #98: agents own their hand-offs. Each gap closed behind flag 6f4e344c8150, and nothing changes
// with the flag off.
import { describe, expect, it } from "vite-plus/test";

import { unbatchedUnflagged } from "../skills/dev-desk/releaseCut.mjs";
import { awaitingAuditList, fileFinding } from "./accountability.mjs";
import {
  handoffsOn,
  helperPart,
  isItemHelper,
  progressMerge,
  propositionRiders,
  sameBuild,
  verdictBuildError,
} from "./handoffs.mjs";
import { unflaggedBlockers } from "./releaseBatches.mjs";
import { auditCheck, changeItems, emptyItems, itemsView } from "./workItems.mjs";

const DEV = "thread:dev-thread-1";
const HELPER = "thread:helper-chat-9";
const OTHER_HELPER = "thread:helper-chat-7";
const AUDITOR = "thread:auditor-chat-5";
const at = (time) => `2026-12-10T${time}.000Z`;
const run = (state, body, time, { by = "agent", actor = DEV, handoffs = true, role } = {}) =>
  changeItems(state, body, {
    at: at(time),
    by,
    id: `x${time.replaceAll(":", "")}`,
    actor,
    owner: DEV,
    handoffs,
    ...(role ? { role } : {}),
  });
const step = (...args) => {
  const result = run(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const item = (state, n = 1) => state.items.find((entry) => entry.number === n);

function oneItem(kind = "ui") {
  let state = step(emptyItems(), { op: "create", title: "Guard wakes" }, "09:00:00", {
    by: "Rigo",
  });
  if (kind === "plumbing") state = step(state, { op: "kind", item: 1, kind }, "09:00:30");
  return state;
}

describe("#98 the flag", () => {
  it("is on on a preview hub, on live only once a batch turned it on, and overridable", () => {
    const flags = (stage) => ({ flags: { "6f4e344c8150": { stage } } });
    expect(handoffsOn({ environment: "preview", flags: flags("dev") })).toBe(true);
    expect(handoffsOn({ environment: "live", flags: flags("dev") })).toBe(false);
    expect(handoffsOn({ environment: "live", flags: flags("everyone") })).toBe(true);
    expect(handoffsOn({ environment: "live", flags: flags("me") })).toBe(true);
    expect(handoffsOn({ environment: "live", flags: null })).toBe(false);
    expect(handoffsOn({ environment: "preview", override: "off" })).toBe(false);
    expect(handoffsOn({ environment: "live", override: "on" })).toBe(true);
  });
});

describe("#98 gap 1: the standing auditor Rigo allowed files findings", () => {
  const body = {
    severity: "note",
    claim: "A claim",
    evidence: "git log",
    origin: "t3code#98",
  };
  const stamp = { actor: "auditor", chat: AUDITOR };
  it("files from the hub's auditor chat even without a desk role", () => {
    const doc = { work: {} };
    expect(fileFinding(doc, body, { at: at("10:00:00"), id: "f1", stamp }).error).toMatch(
      /Only the auditor/,
    );
    const filed = fileFinding(doc, body, {
      at: at("10:00:00"),
      id: "f1",
      stamp,
      auditorThread: AUDITOR,
    });
    expect(filed.error).toBeUndefined();
    expect(filed.finding.id).toBe("f1");
  });
  it("still refuses any other chat", () => {
    const doc = { work: {} };
    const other = { actor: "auditor", chat: HELPER };
    expect(
      fileFinding(doc, body, { at: at("10:00:00"), id: "f2", stamp: other, auditorThread: AUDITOR })
        .error,
    ).toMatch(/Only the auditor/);
  });
});

describe("#98 gap 2: a verdict carries the build it re-checked", () => {
  function checked(build = "abc1234") {
    return step(
      oneItem("plumbing"),
      { op: "verify", item: 1, text: "guard", result: "$ vp test → ok", build },
      "09:02:00",
    );
  }
  const verdict = (state, build, handoffs = true) =>
    auditCheck(
      state,
      { item: 1, outcome: "confirm", text: "re-ran it", ...(build ? { build } : {}) },
      { at: at("09:10:00"), id: "a1", auditor: AUDITOR, handoffs },
    );

  it("matches builds by prefix, both ways", () => {
    expect(sameBuild("abc1234", "abc1234def")).toBe(true);
    expect(sameBuild("ABC1234def", "abc1234")).toBe(true);
    expect(sameBuild("abc1234", "abc1235")).toBe(false);
    expect(sameBuild("abc", "abc")).toBe(false);
    expect(sameBuild(null, "abc1234")).toBe(false);
  });
  it("refuses a verdict with no build, or one for an older check", () => {
    const state = checked();
    expect(verdict(state, null).error).toMatch(
      /say which build you re-checked \(--build abc1234\)/,
    );
    const again = step(
      state,
      { op: "verify", item: 1, text: "fixed", result: "$ vp test → ok", build: "fed9876" },
      "09:05:00",
    );
    const stale = verdict(again, "abc1234");
    expect(stale.error).toMatch(/for abc1234, but #1's agent check is now at fed9876/);
    expect(verdictBuildError(item(again), "zzz")).toMatch(/commit sha/);
  });
  it("counts a verdict for the current check's build", () => {
    const passed = verdict(checked(), "abc1234ffff");
    expect(passed.error).toBeUndefined();
    expect(passed.item.status).toBe("done");
    expect(passed.item.passed.by).toBe("auditor-confirmed");
  });
  it("a dispute on a helper's item tells the dev thread to send the fix back to that helper", () => {
    const built = step(
      oneItem("plumbing"),
      { op: "progress", item: 1, stage: "building", text: "go" },
      "09:01:00",
      { actor: HELPER },
    );
    const state = step(
      built,
      { op: "verify", item: 1, text: "guard", result: "$ vp test → ok", build: "abc1234" },
      "09:02:00",
    );
    const disputed = auditCheck(
      state,
      { item: 1, outcome: "dispute", text: "fails at head", build: "abc1234" },
      { at: at("09:10:00"), id: "a2", auditor: AUDITOR, handoffs: true },
    );
    const wake = disputed.state.phoneWakes.at(-1).text;
    expect(wake).toContain(`A helper built it (chat ${HELPER})`);
    expect(wake).toContain("items brief 1 --fix");
  });
  it("with the flag off, a verdict without a build counts as before", () => {
    expect(verdict(checked(), null, false).error).toBeUndefined();
  });
  it("the auditor's bundle carries the build on its confirm and dispute lines", () => {
    const [entry] = awaitingAuditList({ workItems: { [DEV]: checked() } });
    expect(entry.confirm).toMatch(/--build abc1234$/);
    expect(entry.dispute).toMatch(/--build abc1234$/);
  });
});

describe("#98 gap 3: a proposal the cut would refuse is refused", () => {
  // #1 flagged and passed; #2 unflaggable and merged, not in the batch.
  function twoItems() {
    let state = oneItem();
    state = step(state, { op: "create", title: "Schema change" }, "09:01:00", { by: "Rigo" });
    state = step(state, { op: "flag", item: 2, none: "a migration" }, "09:02:00");
    state = step(
      state,
      { op: "progress", item: 2, stage: "merged", text: "abc1234: done" },
      "09:03:00",
    );
    item(state, 1).status = "done";
    item(state, 2).status = "done";
    return state;
  }
  it("names the unflagged merged work the batch leaves out", () => {
    const refused = run(
      twoItems(),
      { op: "release-propose", items: [1], summary: "Guard wakes" },
      "09:04:00",
    );
    expect(refused.error).toMatch(/couldn't be cut.*#2 Schema change/);
  });
  it("takes a batch that names it", () => {
    const ok = run(
      twoItems(),
      { op: "release-propose", items: [1, 2], summary: "Both" },
      "09:04:00",
    );
    expect(ok.error).toBeUndefined();
  });
  it("with the flag off, proposes as before (the cut still refuses later)", () => {
    const ok = run(
      twoItems(),
      { op: "release-propose", items: [1], summary: "Guard wakes" },
      "09:04:00",
      { handoffs: false },
    );
    expect(ok.error).toBeUndefined();
  });
  it("agrees with the cut guard on the agent view, item by item", () => {
    const state = twoItems();
    state.items.push(
      { number: 3, title: "Legacy", status: "test", comments: [] },
      { number: 4, title: "Reverted", flagged: false, status: "done", reverted: {}, comments: [] },
      { number: 5, title: "Live", flagged: false, status: "done", live: {}, comments: [] },
      { number: 6, title: "Open", flagged: false, status: "agent", comments: [] },
    );
    const view = itemsView(state).items;
    for (const batch of [[1], [2], [1, 2], [3], []]) {
      const hub = propositionRiders(state.items, batch).map((entry) => entry.number);
      const cut = unbatchedUnflagged(view, { items: batch }).map((entry) => entry.number);
      expect(hub).toEqual(cut);
    }
  });
});

describe("#98 gap 4: a helper sets the For you line on its own item", () => {
  const foryou = { op: "foryou", item: 1, next: "Nothing for you: plumbing" };
  function helped() {
    return step(oneItem(), { op: "progress", item: 1, stage: "building", text: "go" }, "09:01:00", {
      actor: HELPER,
    });
  }
  it("lets the item's helper, refuses another helper", () => {
    const state = helped();
    expect(isItemHelper(item(state), HELPER)).toBe(true);
    const own = run(state, foryou, "09:02:00", { actor: HELPER, role: "helper" });
    expect(own.error).toBeUndefined();
    expect(own.item.forYou.next).toBe("Nothing for you: plumbing");
    const other = run(state, foryou, "09:02:00", { actor: OTHER_HELPER, role: "helper" });
    expect(other.error).toMatch(/can't foryou/);
  });
  it("with the flag off, no helper may", () => {
    const off = run(helped(), foryou, "09:02:00", {
      actor: HELPER,
      role: "helper",
      handoffs: false,
    });
    expect(off.error).toMatch(/can't foryou/);
  });
});

describe("#98 gap 5: the hub notes the merge itself", () => {
  it("writes the merge note for `progress merged <sha>: …`, once per commit", () => {
    const first = run(
      oneItem(),
      { op: "progress", item: 1, stage: "merged", text: "abc1234def: guard wakes; vp test fleet" },
      "09:01:00",
    );
    expect(first.comment.text).toBe(
      "Merged into the dev branch at abc1234def: guard wakes; vp test fleet",
    );
    expect(first.mergeNote).toBe(true);
    const again = run(
      first.state,
      { op: "progress", item: 1, stage: "merged", text: "abc1234 again" },
      "09:02:00",
    );
    expect(again.mergeNote).toBeUndefined();
    const notes = item(again.state).comments.filter((c) => c.text.startsWith("Merged into"));
    expect(notes).toHaveLength(1);
  });
  it("refuses a merge without its commit", () => {
    const refused = run(
      oneItem(),
      { op: "progress", item: 1, stage: "merged", text: "done" },
      "09:01:00",
    );
    expect(refused.error).toMatch(/names its commit/);
    expect(progressMerge("done")).toBeNull();
  });
  it("marks the item merged from a merge note written by hand", () => {
    const noted = step(
      oneItem(),
      { op: "comment", item: 1, kind: "note", text: "Merged into the dev branch at abc1234: x" },
      "09:01:00",
      { actor: HELPER },
    );
    expect(item(noted).progress.stage).toBe("merged");
  });
  it("with the flag off, nothing new", () => {
    const off = run(
      oneItem(),
      { op: "progress", item: 1, stage: "merged", text: "done" },
      "09:01:00",
      {
        handoffs: false,
      },
    );
    expect(off.error).toBeUndefined();
    expect(off.mergeNote).toBeUndefined();
    const noted = step(
      oneItem(),
      { op: "comment", item: 1, kind: "note", text: "Merged into the dev branch at abc1234: x" },
      "09:01:00",
      { actor: HELPER, handoffs: false },
    );
    expect(item(noted).progress).toBeUndefined();
  });
});

describe("#98 gap 6: several helpers share one item, each with its part", () => {
  it("keeps every helper that checks in, with the part the dev thread named", () => {
    let state = step(
      oneItem(),
      { op: "progress", item: 1, stage: "helper", text: `${HELPER}: the hub side` },
      "09:01:00",
    );
    state = step(state, { op: "progress", item: 1, stage: "building", text: "hub" }, "09:02:00", {
      actor: HELPER,
    });
    state = step(state, { op: "progress", item: 1, stage: "building", text: "ui" }, "09:03:00", {
      actor: OTHER_HELPER,
    });
    const helpers = item(state).helpers;
    expect(helpers.map((h) => h.thread)).toEqual([HELPER, OTHER_HELPER]);
    expect(helpers[0].part).toBe("the hub side");
    // Both stay the item's helpers, so both may set its For you line.
    expect(isItemHelper(item(state), HELPER)).toBe(true);
    expect(isItemHelper(item(state), OTHER_HELPER)).toBe(true);
  });
  it("reads a part only from a chat id", () => {
    expect(helperPart("helper-98 branch: x")).toBeNull();
    expect(helperPart("thread:abc-123: the UI")).toEqual({
      thread: "thread:abc-123",
      part: "the UI",
    });
    expect(helperPart("plain words")).toBeNull();
  });
});

describe("#98 auditor dispute: shared helpers keep each other's merges", () => {
  // #1 unflaggable, shared: helper A merged its part, then helper B checks in.
  function shared() {
    let state = step(oneItem("plumbing"), { op: "flag", item: 1, none: "a migration" }, "09:00:40");
    state = step(state, { op: "progress", item: 1, stage: "building", text: "a" }, "09:01:00", {
      actor: HELPER,
    });
    state = step(
      state,
      { op: "progress", item: 1, stage: "merged", text: "aaa1111: part A" },
      "09:02:00",
      { actor: HELPER },
    );
    return step(state, { op: "progress", item: 1, stage: "building", text: "b" }, "09:03:00", {
      actor: OTHER_HELPER,
    });
  }
  it("B's check-in never clears A's merge: the cut, the propose guard and the blockers see it", () => {
    const state = shared();
    expect(item(state).progress.stage).toBe("building");
    const view = itemsView(state).items;
    expect(unbatchedUnflagged(view, { items: [] }).map((entry) => entry.number)).toEqual([1]);
    expect(propositionRiders(state.items, []).map((entry) => entry.number)).toEqual([1]);
    expect(unflaggedBlockers(state).map((entry) => entry.number)).toEqual([1]);
  });
  it("a dispute about A's merge names only A", () => {
    let state = step(
      shared(),
      { op: "verify", item: 1, text: "part A", result: "$ vp test → ok", build: "aaa1111" },
      "09:04:00",
    );
    const disputed = auditCheck(
      state,
      { item: 1, outcome: "dispute", text: "fails", build: "aaa1111" },
      { at: at("09:10:00"), id: "a3", auditor: AUDITOR, handoffs: true },
    );
    state = disputed.state;
    const wake = state.phoneWakes.at(-1).text;
    expect(wake).toContain(`(chat ${HELPER})`);
    expect(wake).not.toContain(OTHER_HELPER);
    expect(item(state).check.audit.helper).toBe(HELPER);
  });
});

describe("#98 auditor dispute: the propose guard checks the list the hub saves", () => {
  function manyItems(n) {
    let state = emptyItems();
    for (let i = 1; i <= n; i += 1)
      state = step(state, { op: "create", title: `Item ${i}` }, "09:00:00", { by: "Rigo" });
    for (const entry of state.items) entry.status = "done";
    return state;
  }
  it("refuses a list it would cut short, so an unflagged merge can't fall off the batch", () => {
    let state = manyItems(41);
    state = step(state, { op: "flag", item: 41, none: "schema" }, "09:01:00");
    const numbers = Array.from({ length: 41 }, (_, i) => i + 1);
    const refused = run(
      state,
      { op: "release-propose", items: numbers, summary: "All" },
      "09:02:00",
    );
    expect(refused.error).toMatch(/at most 40 items; this names 41/);
    expect((refused.state?.batches ?? []).length).toBe(0);
  });
  it("reads '#n' and repeats the way the hub saves them", () => {
    let state = manyItems(2);
    state = step(state, { op: "flag", item: 2, none: "schema" }, "09:01:00");
    const ok = run(
      state,
      { op: "release-propose", items: ["#1", "1", "#2"], summary: "Both" },
      "09:02:00",
    );
    expect(ok.error).toBeUndefined();
    expect(ok.batch.items).toEqual([1, 2]);
  });
});

describe("#98 auditor dispute round 2: a repeat report of a merge keeps who merged it", () => {
  it("A merges abc1234, B checks in, the dev thread reports abc1234 again: the dispute names A", () => {
    let state = step(oneItem("plumbing"), { op: "flag", item: 1, none: "a migration" }, "09:00:40");
    state = step(state, { op: "progress", item: 1, stage: "building", text: "a" }, "09:01:00", {
      actor: HELPER,
    });
    state = step(
      state,
      { op: "progress", item: 1, stage: "merged", text: "abc1234: part A" },
      "09:02:00",
      { actor: HELPER },
    );
    state = step(state, { op: "progress", item: 1, stage: "building", text: "b" }, "09:03:00", {
      actor: OTHER_HELPER,
    });
    // The dev thread's hand-back reports the same commit, as a progress line and as a note.
    state = step(
      state,
      { op: "progress", item: 1, stage: "merged", text: "abc1234: handback" },
      "09:04:00",
    );
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "note",
        text: "Merged into the dev branch at abc1234: again",
      },
      "09:04:30",
      { actor: OTHER_HELPER },
    );
    expect(item(state).merges).toEqual([{ sha: "abc1234", actor: HELPER, at: at("09:02:00") }]);
    state = step(
      state,
      { op: "verify", item: 1, text: "part A", result: "$ vp test → ok", build: "abc1234" },
      "09:05:00",
    );
    const disputed = auditCheck(
      state,
      { item: 1, outcome: "dispute", text: "fails", build: "abc1234" },
      { at: at("09:10:00"), id: "a4", auditor: AUDITOR, handoffs: true },
    );
    expect(item(disputed.state).check.audit.helper).toBe(HELPER);
    const wake = disputed.state.phoneWakes.at(-1).text;
    expect(wake).toContain(`(chat ${HELPER})`);
    expect(wake).not.toContain(OTHER_HELPER);
  });
});
