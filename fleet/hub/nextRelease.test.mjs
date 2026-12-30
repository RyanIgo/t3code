// One rolling Next release: passed items join and leave by themselves, one press ships exactly
// what Rigo's screen showed, and a release keeps one number that is never used again.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { setDeployNext, setRollingSince } from "./deployPick.mjs";
import { needSnoozeBody, needsList } from "./needs.mjs";
import { nextRelease, releaseWords } from "./nextRelease.mjs";
import { changeItems, itemsView, planWake } from "./workItems.mjs";

const DEV = "dev-thread-0180";
const at = (minute) => `2026-12-16T18:${String(minute).padStart(2, "0")}:00.000Z`;
const card = (number, outcome) => [
  { id: `t${number}`, kind: "test", by: "agent", at: at(0), text: "Look" },
  ...(outcome
    ? [{ id: `r${number}`, kind: "result", by: "Rigo", at: at(1), testId: `t${number}`, outcome }]
    : []),
];
const passed = (number, over = {}) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "done",
  flagged: true,
  comments: card(number, "pass"),
  ...over,
});
const testing = (number, over = {}) =>
  passed(number, { status: "test", comments: card(number), ...over });
const start = (over = {}) => ({
  version: 10,
  humanVersion: 1,
  toldVersion: 10,
  agentSeen: 10,
  items: [passed(1), passed(2), testing(3)],
  batches: [{ id: "old", number: 52, status: "used", items: [9], deploy: "d71", log: [] }],
  deploys: [
    {
      id: "d71",
      number: 71,
      status: "done",
      batch: "old",
      items: [9],
      steps: [],
      prs: [],
      version: 1,
    },
  ],
  ...over,
});
let count = 0;
const change = (state, body, by = "Rigo") =>
  changeItems(state, body, {
    at: at(5 + (count += 1)),
    by,
    id: `x${count}`,
    actor: DEV,
    owner: DEV,
  });
const ok = (...args) => {
  const result = change(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const press = (release, items, over = {}) => ({
  op: "deploy-request",
  urgency: "now",
  release,
  items,
  ...over,
});
const last = (state) => state.deploys.at(-1);

beforeEach(() => {
  count = 0;
  setRollingSince("2026-12-16T17:00:00.000Z");
  setDeployNext(true);
});
afterEach(() => {
  setRollingSince(null);
  setDeployNext(false);
});

describe("what is in the next release", () => {
  it("holds passed items, above every old batch and deploy number", () => {
    expect(nextRelease(start())).toMatchObject({ number: 72, items: [1, 2], blocked: [] });
  });

  it("takes an item when it passes and drops it when it is failed", () => {
    const joined = ok(start(), { op: "result", item: "wi_3", test: "t3", outcome: "pass" });
    expect(nextRelease(joined).items).toEqual([1, 2, 3]);
    const left = ok(joined, {
      op: "result",
      item: "wi_3",
      test: "t3",
      outcome: "fail",
      text: "Broken",
    });
    expect(nextRelease(left).items).toEqual([1, 2]);
  });

  it("lets only Rigo leave an item out and put it back", () => {
    const body = { op: "release-leave-out", item: "wi_2" };
    expect(change(start(), body, "agent").error).toBeTruthy();
    const out = ok(start(), body);
    expect(nextRelease(out)).toMatchObject({ items: [1], out: [2] });
    expect(nextRelease(ok(out, { op: "release-put-back", item: "wi_2" })).items).toEqual([1, 2]);
  });

  it("leaves out everything on the same flag: the flag is what turns the work on", () => {
    const shared = { flag: { name: "one-flag" } };
    const state = start({ items: [passed(1, shared), passed(2, shared), passed(5)] });
    const out = ok(state, { op: "release-leave-out", item: "wi_2" });
    expect(nextRelease(out)).toMatchObject({ items: [5], out: [1, 2] });
    const back = ok(out, { op: "release-put-back", item: "wi_1" });
    expect(nextRelease(back).items).toEqual([1, 2, 5]);
  });

  it("won't leave out an item with no flag: it would ship anyway", () => {
    const state = start({
      items: [passed(1), passed(2, { flagged: false, unflaggable: "schema" })],
    });
    expect(change(state, { op: "release-leave-out", item: "wi_2" }).error).toContain(
      "no release flag",
    );
  });

  it("is blocked, in plain words, by merged work with no flag that hasn't passed", () => {
    const state = start({
      items: [
        passed(1),
        testing(3, { flagged: false, unflaggable: "schema", merges: [{ sha: "a1" }] }),
      ],
    });
    expect(nextRelease(state).blocked).toEqual([
      { item: 3, why: "still needs your Pass", carry: true },
    ]);
    expect(change(state, press(72, [1])).error).toContain("#3 still needs your Pass");
    const anyway = ok(state, press(72, [1], { anyway: { reason: "Safe", carry: [3] } }));
    expect(anyway.batches.at(-1)).toMatchObject({ items: [1, 3], bypass: { unpassed: [3] } });
  });
});

describe("a live item passed again", () => {
  it("joins the next release with its follow-up, and not before the new pass", () => {
    const live = passed(4, { deployedAt: at(2) });
    expect(nextRelease(start({ items: [live] })).items).toEqual([]);
    const again = {
      ...live,
      comments: [
        ...live.comments,
        { id: "t4b", kind: "test", by: "agent", at: at(3), text: "Look again" },
        { id: "r4b", kind: "result", by: "Rigo", at: at(4), testId: "t4b", outcome: "pass" },
      ],
    };
    expect(nextRelease(start({ items: [again] })).items).toEqual([4]);
  });

  it("stays out when the auditor confirms its check after it went live (#245, release 109)", () => {
    const live = passed(4, { deployedAt: at(2) });
    const audited = {
      ...live,
      check: { ...live.check, audit: { at: at(5), outcome: "confirmed" } },
    };
    expect(nextRelease(start({ items: [audited] })).items).toEqual([]);
  });
});

describe("what passed before the flow was on", () => {
  const OLD = "2026-12-04T12:00:00.000Z";
  const old = (number, over = {}) => {
    const item = passed(number, over);
    return { ...item, comments: item.comments.map((comment) => ({ ...comment, at: OLD })) };
  };
  const past = (over = {}) => start({ items: [old(6), old(7, { flagged: undefined })], ...over });
  const ready = (state) =>
    needsList({ [DEV]: state }, new Map(), Date.parse(at(50))).needs.filter((need) => need.release);

  it("never becomes a ready release, and never blocks one", () => {
    expect(nextRelease(past())).toMatchObject({ items: [], earlier: [6, 7], blocked: [] });
    expect(itemsView(past()).releaseReady).toEqual([]);
    expect(ready(past())).toEqual([]);
    const withNew = past({ items: [...past().items, passed(8)] });
    expect(nextRelease(withNew)).toMatchObject({ items: [8], blocked: [] });
    expect(ready(withNew)[0].release.items).toHaveLength(1);
  });

  it("joins when it passes again", () => {
    const state = past({ items: [old(6, { status: "test" })] });
    const again = ok(state, { op: "result", item: "wi_6", test: "t6", outcome: "pass" });
    expect(nextRelease(again)).toMatchObject({ items: [6], earlier: [] });
  });

  it("joins when a release still open at the switch held it", () => {
    const batch = { id: "b53", number: 53, notPassed: [], deploy: null, items: [6] };
    const open = past({ batches: [{ ...batch, status: "proposed", log: [{ at: OLD }] }] });
    expect(nextRelease(open)).toMatchObject({ earlier: [7], older: [{ number: 53 }] });
    expect(nextRelease(ok(open, { op: "release-withdraw", batch: "b53" }))).toMatchObject({
      items: [6],
      earlier: [7],
    });
    const closed = past({ batches: [{ ...batch, status: "withdrawn", log: [{ at: OLD }] }] });
    expect(nextRelease(closed)).toMatchObject({ items: [], earlier: [6, 7] });
  });

  it("is added by Rigo or the dev thread, and still takes his press", () => {
    for (const by of ["Rigo", "agent"]) {
      const added = ok(past(), { op: "release-add", item: "wi_6" }, by);
      expect(nextRelease(added)).toMatchObject({ items: [6], earlier: [7] });
      expect(added.deploys).toHaveLength(1);
    }
    expect(change(start(), { op: "release-add", item: "wi_3" }).error).toContain("#3");
  });

  it("still blocks while it is merged, unflagged and not passed", () => {
    const state = start({
      items: [passed(1), { ...testing(5, { flagged: false, merges: [{ sha: "a1" }] }) }],
    });
    expect(nextRelease(state).blocked).toMatchObject([{ item: 5 }]);
  });

  it.each([
    [{ verdict: "inside" }, false],
    [{ verdict: "inside", live: true }, true],
    [{ verdict: "unknown" }, true],
  ])("with no flag, stops a start only when git shows it would go live: %o", (seen, starts) => {
    const commit = "c".repeat(40);
    const sha = "d".repeat(40);
    let state = past({ items: [passed(1), old(7, { flagged: false, merges: [{ sha }] })] });
    state = ok(state, press(72, [1]));
    state.batches.at(-1).release = { branch: "release/b72-x", commit };
    const mergeChecks = [{ commit, items: [{ item: 7, shas: [sha], ...seen }] }];
    const result = change(state, { op: "deploy-start", batch: "72", mergeChecks }, "agent");
    expect(!result.error).toBe(starts);
  });
});

describe("the press", () => {
  it("makes one approved release of what the screen showed, under its number", () => {
    const state = ok(start(), press(72, [1, 2]));
    expect(last(state)).toMatchObject({ number: 72, status: "requested" });
    expect(state.batches.at(-1)).toMatchObject({ number: 72, status: "approved", items: [1, 2] });
    expect(nextRelease(state)).toMatchObject({ number: 73, items: [] });
  });

  it("refuses a list that changed, naming the new one, and starts nothing", () => {
    const changed = ok(start(), { op: "result", item: "wi_3", test: "t3", outcome: "pass" });
    const result = change(changed, press(72, [1, 2]));
    expect(result.error).toContain("Release 72 now has #1, #2 and #3");
    expect(changed.deploys).toHaveLength(1);
  });

  it("refuses a press that doesn't say what was on screen", () => {
    expect(change(start(), { op: "deploy-request", urgency: "now" }).error).toContain("Reload");
  });

  it("is only Rigo's", () => {
    expect(change(start(), press(72, [1, 2]), "agent").error).toBeTruthy();
  });

  it("from the phone and the computer gives one release", () => {
    const first = ok(start(), press(72, [1, 2]));
    const second = change(first, press(72, [2, 1]));
    expect(second.error).toBeUndefined();
    expect(second.state.deploys.filter((deploy) => deploy.number === 72)).toHaveLength(1);
    expect(second.state.batches.filter((batch) => batch.number === 72)).toHaveLength(1);
  });

  it("freezes the list: a later pass goes in the following release", () => {
    const pressed = ok(start(), press(72, [1, 2]));
    const later = ok(pressed, { op: "result", item: "wi_3", test: "t3", outcome: "pass" });
    expect(later.batches.at(-1).items).toEqual([1, 2]);
    expect(nextRelease(later)).toMatchObject({ number: 73, items: [3] });
  });

  it("while one runs queues the next, which starts by itself", () => {
    let state = ok(start(), press(72, [1, 2]));
    state = ok(state, { op: "deploy-start" }, "agent");
    state = ok(state, { op: "result", item: "wi_3", test: "t3", outcome: "pass" });
    state = ok(state, press(73, [3]));
    expect(last(state)).toMatchObject({ number: 73, status: "queued" });
    state = ok(state, { op: "deploy-done", text: "live" }, "agent");
    expect(last(state)).toMatchObject({ number: 73, status: "requested" });
    expect(planWake(state, DEV, at(59)).wake.text).not.toMatch(/(?<!-)\bbatch #\d|deploy #\d/i);
  });

  it("ends before it starts when one of its items is reopened", () => {
    const pressed = ok(start(), press(72, [1, 2]));
    const state = ok(pressed, {
      op: "result",
      item: "wi_2",
      test: "t2",
      outcome: "fail",
      text: "Broken",
    });
    expect(last(state)).toMatchObject({ status: "cancelled" });
    expect(last(state).cancelReason).toContain("#2");
    expect(change(state, { op: "deploy-start", batch: "72" }, "agent").error).toBeTruthy();
    expect(nextRelease(state)).toMatchObject({ number: 73, items: [1] });
  });

  it.each([
    ["undone", [[{ op: "deploy-cancel" }, "Rigo"]]],
    [
      "failed",
      [
        [{ op: "deploy-start" }, "agent"],
        [{ op: "deploy-failed", text: "Build broke" }, "agent"],
      ],
    ],
  ])("%s keeps its number; its items wait in the next one for a new press", (_name, steps) => {
    let state = ok(start(), press(72, [1, 2]));
    for (const [body, by] of steps) state = ok(state, body, by);
    expect(nextRelease(state)).toMatchObject({ number: 73, items: [1, 2] });
    expect(change(state, press(72, [1, 2])).error).toContain("Release 72 was stopped");
    expect(change(state, { op: "deploy-start", batch: "72" }, "agent").error).toBeTruthy();
  });
});

describe("work he never saw", () => {
  const commit = "c".repeat(40);
  const cut = (verdict) => {
    let state = ok(start(), press(72, [1, 2]));
    state.batches.at(-1).release = { branch: "release/b72-x", commit };
    // Merged, passed and unflagged only after the press.
    state.items.push(passed(4, { flagged: false, merges: [{ sha: "d".repeat(40) }] }));
    const items = verdict ? [{ item: 4, shas: ["d".repeat(40)], verdict }] : [];
    return change(
      state,
      { op: "deploy-start", batch: "72", mergeChecks: [{ commit, items }] },
      "agent",
    );
  };
  it.each(["inside", "unknown", null])("can't start a release that holds it (%s)", (verdict) => {
    expect(cut(verdict).error).toContain("#4");
  });
  it("doesn't hold back a release cut before it merged", () => {
    expect(cut("outside").error).toBeUndefined();
  });
});

describe("a release made before the rolling one", () => {
  const proposed = () =>
    start({
      batches: [
        ...start().batches,
        {
          id: "b53",
          number: 53,
          status: "proposed",
          items: [1],
          notPassed: [],
          log: [],
          deploy: null,
        },
      ],
    });

  it("finishes under its old number, its items in one place only", () => {
    const view = itemsView(proposed()).nextRelease;
    expect(view.items).toEqual([2]);
    expect(view.older).toMatchObject([{ number: 53 }]);
    const state = ok(proposed(), press(53, [1]));
    expect(last(state)).toMatchObject({ number: 53, status: "requested", requestBatch: "b53" });
    expect(nextRelease(state)).toMatchObject({ number: 72, items: [2] });
  });

  it("offers its Deploy under a key an older page can't turn into a decline", () => {
    const need = needsList({ [DEV]: proposed() }, new Map(), Date.parse(at(50))).needs.find(
      (entry) => entry.release?.number === 53,
    );
    expect(change(proposed(), { op: "release-decline", batch: need.batch }).error).toBeTruthy();
    const later = ok(proposed(), needSnoozeBody(need, "2026-12-20T12:00:00.000Z"));
    expect(later.batches.at(-1).snoozedUntil).toBeTruthy();
  });

  it("is checked again at the press, even once approved", () => {
    const state = proposed();
    Object.assign(state.batches.at(-1), { status: "approved", items: [1, 3] });
    expect(nextRelease(state).older[0].unpassed).toEqual([3]);
    expect(change(state, press(53, [1, 3])).error).toContain("#3 hasn't passed");
  });

  it("a press on one never approves another", () => {
    const state = proposed();
    state.batches.push({ ...state.batches.at(-1), id: "b54", number: 54, items: [3] });
    const after = ok(state, press(53, [1], { anyway: { batch: "b54", carry: [] } }));
    expect(after.batches.at(-1).status).toBe("proposed");
  });

  it("a proposal that isn't a list gets an answer, not a crash", () => {
    expect(change(start(), { op: "release-propose", items: "1" }, "agent").message).toContain("#1");
  });

  it("an old desk tool's proposal makes nothing and says where each item stands", () => {
    const result = change(
      start(),
      { op: "release-propose", items: [1, 3], summary: "Two things" },
      "agent",
    );
    expect(result.error).toBeUndefined();
    expect(result.state.batches).toHaveLength(1);
    expect(result.message).toContain("#1 is in it");
    expect(result.message).toContain("#3 hasn't passed yet");
  });
});

describe("Needs you", () => {
  const list = (state) =>
    needsList({ [DEV]: state }, new Map(), Date.parse(at(50))).needs.filter(
      (need) => need.release !== undefined,
    );

  it("offers Deploy with every item, and Later hides it", () => {
    const [need] = list(start());
    expect(need).toMatchObject({
      text: "Release 72 is ready to deploy",
      options: ["Deploy"],
      release: { number: 72, items: [{ number: 1, title: "Item 1" }, { number: 2 }] },
    });
    const later = ok(start(), needSnoozeBody(need, "2026-12-20T12:00:00.000Z"));
    expect(list(later)).toEqual([]);
  });
});

describe("words", () => {
  it("say one number and leave commands alone", () => {
    const state = start();
    expect(
      releaseWords(state, "Deploy #71 (batch #52): run --batch 52 for the release batch"),
    ).toBe("Release 52 (release 52): run --batch 52 for the release");
  });

  it("only Rigo has a way past a release, and there is no batch step to override", () => {
    const override = { op: "release-override", reason: "hub was down" };
    expect(change(start(), override, "agent").error).toMatch(/Only Rigo/);
    expect(change(start(), override).error).toMatch(/no batch step to override/);
  });
});
