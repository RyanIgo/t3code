// Gaps between what the desk says and what the hub does: flag, helper questions, holds, release fixes.
import { describe, expect, it } from "vite-plus/test";

import { proposed } from "./fixtures/releases.mjs";
import { needsList } from "./needs.mjs";
import { planHelperWake } from "./stalls.mjs";
import { changeItems, emptyItems, flagOffReason, itemsView } from "./workItems.mjs";
import { flagBody } from "../skills/dev-desk/flagArgs.mjs";
import { batchFlags, unbatchedUnflagged } from "../skills/dev-desk/releaseCut.mjs";

const DEV = "dev-thread-0001";
const HELPER = "helper-thread-0001";
const at = (minute) => `2026-12-14T10:${String(minute).padStart(2, "0")}:00.000Z`;
/** One op on the dev thread's items. `role` set: the who-may-do-what rules are on (#93). */
const run = (state, body, minute, { by = "agent", actor = DEV, role = null } = {}) =>
  changeItems(state, body, { at: at(minute), by, id: `w${minute}`, actor, owner: DEV, role });
const step = (...args) => {
  const result = run(...args);
  if (result.error) throw new Error(result.error);
  return result;
};
const asRigo = { by: "Rigo", actor: undefined, role: "rigo" };
const asDev = { role: "dev" };
const needs = (state) => needsList({ [DEV]: state }, new Map(), Date.parse(at(59))).needs;

/** #18's case: a legacy item (made before flags, flagged false) that Rigo passed: done. */
function legacyDone() {
  let { state } = step(emptyItems(), { op: "create", title: "Phone bottom bar" }, 0, asRigo);
  state.items[0].flagged = false;
  state = step(state, { op: "status", item: 1, status: "done" }, 1, asRigo).state;
  return state;
}

describe("#112: `items flag N flagged` on a done item", () => {
  it("the old body (only take back a `none`) is refused with the reason, not answered done", () => {
    const state = legacyDone();
    const result = run(state, { op: "flag", item: 1, none: null }, 2, asDev);
    expect(result.error).toMatch(/nothing to take back/);
    expect(result.error).toContain("items flag 1 on");
  });

  it("`flagged` now puts it behind its flag, so it stops blocking batches", () => {
    let state = legacyDone();
    state.items[0].progress = { stage: "merged" };
    // The cut guard: a batch without #1 is refused while #1 ships with no flag.
    expect(unbatchedUnflagged(state.items, { items: [] }).map((item) => item.number)).toEqual([1]);
    state = step(state, flagBody(1, ["1", "flagged"]), 2, asDev).state;
    expect(itemsView(state).items[0].flagged).toBe(true);
    expect(flagOffReason(state, state.items[0])).toBeNull();
    expect(unbatchedUnflagged(state.items, { items: [] })).toEqual([]);
  });

  it("`flagged` still takes back a `none` on an item that had one", () => {
    let { state } = step(emptyItems(), { op: "create", title: "Schema" }, 0, asRigo);
    state = step(state, flagBody(1, ["1", "none", "schema", "change"]), 1, asDev).state;
    expect(state.items[0].unflaggable).toMatchObject({ reason: "schema change" });
    state = step(state, flagBody(1, ["1", "flagged"]), 2, asDev).state;
    expect(state.items[0]).not.toHaveProperty("unflaggable");
    expect(state.items[0].flagged).toBe(true);
  });

  it("the desk's words map to the bodies the hub reads", () => {
    expect(flagBody(3, ["3", "flagged"])).toEqual({
      op: "flag",
      item: 3,
      none: null,
      flagged: true,
    });
    expect(flagBody(3, ["3", "on"])).toEqual({ op: "flag", item: 3, flagged: true });
    expect(flagBody(3, ["3", "reverted", "abc1234"])).toEqual({
      op: "flag",
      item: 3,
      reverted: true,
      revert: "abc1234",
    });
    expect(flagBody(3, ["3", "my-flag"])).toEqual({ op: "flag", item: 3, name: "my-flag" });
    expect(flagBody(3, ["3", "name", "my-flag-2"])).toEqual({
      op: "flag",
      item: 3,
      name: "my-flag-2",
    });
  });

  it("#245: `name <flag>` makes the cut switch on the follow-up's flag, not the shipped one", () => {
    let { state } = step(emptyItems(), { op: "create", title: "Modes" }, 0, asRigo);
    state = step(state, flagBody(1, ["1", "flagged"]), 1, asDev).state;
    const first = batchFlags(state.items, [1]);
    expect(first).toEqual([state.items[0].id]);
    state = step(state, flagBody(1, ["1", "name", `${first[0]}-2`]), 2, asDev).state;
    expect(batchFlags(state.items, [1])).toEqual([`${first[0]}-2`]);
  });
});

describe("#114: the wake says where a helper's question went, and the dev thread can act on it", () => {
  const ask = {
    op: "comment",
    item: 1,
    kind: "question",
    type: "question",
    text: "Archive the 302 chats now?",
    options: ["Yes: go with Yes", "Later: go with Later"],
    rec: "Yes",
    changes: "What happens next",
    by: "agent",
  };
  const wakeFor = (state, asked, body = ask) => {
    planHelperWake(state, body, state.items[0], {
      at: at(5),
      id: "w5",
      actor: HELPER,
      owner: DEV,
      comment: asked.comment ?? null,
    });
    return state.phoneWakes.at(-1).text;
  };
  const withItem = () =>
    step(emptyItems(), { op: "create", title: "Fleet audit" }, 0, asRigo).state;

  it("rules on: the question is on Rigo's list, and the wake says so (bc3ab5d2's case)", () => {
    const asked = step(withItem(), ask, 1, { actor: HELPER, role: "helper" });
    const { state } = asked;
    expect(asked.comment.routed).toBeUndefined();
    expect(needs(state)).toHaveLength(1);
    const wake = wakeFor(state, asked);
    expect(wake).not.toContain("NOT on Rigo's Needs you");
    expect(wake).toContain("went straight to Rigo's Needs you");
    const ref = asked.comment.id.slice(0, 8);
    expect(wake).toContain(`items unask 1 ${ref}`);
    expect(wake).not.toContain("items answer");
    expect(wake).not.toContain("items escalate");
    // What the wake offers works; what it no longer offers is what the hub refuses.
    expect(
      run(state, { op: "answer", item: 1, question: ref, answer: "Yes" }, 6, asDev).error,
    ).toMatch(/Only Rigo answers/);
    const taken = step(
      state,
      { op: "withdraw-question", item: 1, question: ref, reason: "answered the helper" },
      6,
      asDev,
    ).state;
    expect(needs(taken)).toEqual([]);
  });

  it("rules on: a raised question block is Rigo's too, and the wake says unblock (aecfc787's case)", () => {
    const body = {
      op: "block",
      item: 1,
      kind: "question",
      type: "question",
      text: "Which machine runs the batch?",
      options: ["One: go with one", "Two: go with two"],
      rec: "One",
      changes: "What happens next",
      by: "agent",
    };
    const blocked = step(withItem(), body, 1, { actor: HELPER, role: "helper" });
    const { state } = blocked;
    expect(state.items[0].blocked.routed).toBeUndefined();
    const wake = wakeFor(state, blocked, body);
    expect(wake).toContain("went straight to Rigo's Needs you");
    expect(wake).toContain("items unblock 1");
    expect(wake).not.toContain("escalate");
    expect(run(state, { op: "escalate", item: 1, question: "block" }, 6, asDev).error).toBeTruthy();
    expect(
      step(state, { op: "block", item: 1, clear: true }, 6, asDev).state.items[0].blocked,
    ).toBeFalsy();
  });

  it("rules off (#74): still with the dev thread first; answer and escalate work as the wake says", () => {
    const asked = step(withItem(), ask, 1, { actor: HELPER });
    const { state } = asked;
    expect(asked.comment.routed).toBe(HELPER);
    const wake = wakeFor(state, asked);
    expect(wake).toContain("NOT on Rigo's Needs you");
    const ref = asked.comment.id.slice(0, 8);
    expect(
      step(state, { op: "answer", item: 1, question: ref, answer: "Yes" }, 6).error,
    ).toBeUndefined();
  });

  it("rules on, held item: a helper's question takes it off hold, so it is listed and the wake is true (auditor's case)", () => {
    for (const status of ["waiting", "parked"]) {
      let state = withItem();
      state = step(state, { op: "status", item: 1, status, reason: "on IT" }, 1, asDev).state;
      const asked = step(state, ask, 2, { actor: HELPER, role: "helper" });
      state = asked.state;
      expect(state.items[0].status).toBe("test");
      expect(needs(state)).toHaveLength(1);
      expect(wakeFor(state, asked)).toContain("went straight to Rigo's Needs you");
    }
  });

  it("the wake never says 'on Rigo's Needs you' for a question that isn't listed", () => {
    const asked = step(withItem(), ask, 1, { actor: HELPER, role: "helper" });
    const { state } = asked;
    // However the item ends up held or put away, the wake reads what Needs you shows.
    for (const [over, why] of [
      [{ status: "waiting" }, "the item is waiting"],
      [{ stashed: true }, "the item is stashed"],
      [{ status: "done" }, "the item is done"],
    ]) {
      const copy = structuredClone(state);
      Object.assign(copy.items[0], over);
      expect(needs(copy)).toEqual([]);
      const wake = wakeFor(copy, asked);
      expect(wake).not.toContain("went straight to Rigo's Needs you");
      expect(wake).toContain(`NOT on Rigo's Needs you (${why})`);
      expect(wake).toContain(`items unask 1 ${asked.comment.id.slice(0, 8)}`);
    }
  });
});

describe("#115: Waiting or Parked can't hide a question from Rigo", () => {
  const withQuestion = () => {
    const { state } = step(emptyItems(), { op: "create", title: "Mockup" }, 0, asRigo);
    return step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Say which header you want, then I build it.",
        options: ["Done: go with Done", "Skip", "Other: something else"],
        rec: "Done",
        changes: "What happens next",
      },
      1,
      asDev,
    );
  };

  it("the agent's move to Waiting is refused while it's open, with how to resolve it", () => {
    const { state, comment } = withQuestion();
    expect(needs(state)).toHaveLength(1);
    const result = run(
      state,
      { op: "status", item: 1, status: "waiting", reason: "on Rigo" },
      2,
      asDev,
    );
    expect(result.error).toMatch(/hide it from his Needs you/);
    expect(result.error).toContain(`items unask 1 ${comment.id.slice(0, 8)}`);
    // Parking settles it instead: the question leaves his list, noted on the History.
    const parked = run(
      state,
      { op: "status", item: 1, status: "parked", reason: "on Rigo" },
      2,
      asDev,
    );
    expect(parked.error).toBeUndefined();
    expect(needs(parked.state)).toEqual([]);
    // Other moves are fine.
    expect(run(state, { op: "status", item: 1, status: "agent" }, 2, asDev).error).toBeUndefined();
  });

  it("after the question is answered or taken back, it can wait", () => {
    const { state, comment } = withQuestion();
    const answered = step(
      state,
      { op: "answer", item: 1, question: comment.id, answer: "Done" },
      2,
      asRigo,
    ).state;
    expect(
      run(answered, { op: "status", item: 1, status: "waiting", reason: "on IT" }, 3, asDev).error,
    ).toBeUndefined();
    const taken = step(
      state,
      { op: "withdraw-question", item: 1, question: comment.id, reason: "settled" },
      2,
      asDev,
    ).state;
    expect(
      run(taken, { op: "status", item: 1, status: "parked", reason: "next week" }, 3, asDev).error,
    ).toBeUndefined();
  });

  it("a raised question to Rigo blocks it too; Rigo himself may still park the item", () => {
    const { state } = step(emptyItems(), { op: "create", title: "Mockup" }, 0, asRigo);
    const blocked = step(
      state,
      {
        op: "block",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which layout?",
        options: ["One: go with one", "Two: go with two"],
        rec: "One",
        changes: "What happens next",
      },
      1,
      asDev,
    ).state;
    expect(
      run(blocked, { op: "status", item: 1, status: "waiting", reason: "x" }, 2, asDev).error,
    ).toContain("items unblock 1");
    expect(
      run(blocked, { op: "status", item: 1, status: "parked", reason: "later" }, 2, asRigo).error,
    ).toBeUndefined();
  });
});

describe("#117: a fix on the release branch moves the batch's release commit", () => {
  const OLD = "5cab33ff16aa";
  const NEW = "3cfc6118f4bb";
  function approvedCut() {
    let { state } = step(emptyItems(), { op: "create", title: "Repo glance" }, 0, asRigo);
    state = step(state, { op: "status", item: 1, status: "done" }, 1, asRigo).state;
    state = proposed(state, [1], at(2), { summary: "Glance" });
    state = step(state, { op: "release-approve", batch: 1 }, 3, asRigo).state;
    return step(
      state,
      { op: "release-cut", batch: 1, branch: "release/b1-x", commit: OLD, from: "aaaa111" },
      4,
      asDev,
    ).state;
  }
  const fix = { op: "release-fix", batch: 1, branch: "release/b1-x", commit: NEW, previous: OLD };

  it("records the new commit, keeps the old one in its fixes, and logs the move", () => {
    const state = step(
      approvedCut(),
      { ...fix, reason: "Mac build: rename repoGlance" },
      5,
      asDev,
    ).state;
    const batch = itemsView(state).batches[0];
    expect(batch.release).toMatchObject({ branch: "release/b1-x", commit: NEW, from: "aaaa111" });
    expect(batch.release.fixes).toEqual([
      expect.objectContaining({
        from: OLD,
        commit: NEW,
        by: DEV,
        reason: "Mac build: rename repoGlance",
      }),
    ]);
    expect(batch.log.at(-1)).toMatchObject({ what: "release branch fixed" });
    expect(batch.log.at(-1).note).toContain(`${OLD.slice(0, 10)} -> ${NEW.slice(0, 10)}`);
  });

  it("refuses a stale previous commit, another branch, the same commit, Rigo, helpers, and no cut", () => {
    const state = approvedCut();
    expect(run(state, { ...fix, previous: "deadbeef" }, 5, asDev).error).toMatch(
      /records 5cab33ff16/,
    );
    expect(run(state, { ...fix, branch: "release/b2-y" }, 5, asDev).error).toMatch(
      /release branch is release\/b1-x/,
    );
    expect(run(state, { ...fix, commit: OLD }, 5, asDev).error).toMatch(/already records/);
    expect(run(state, fix, 5, asRigo).error).toMatch(/dev thread/);
    expect(run(state, fix, 5, { actor: HELPER, role: "helper" }).error).toBeTruthy();
    expect(run(state, { ...fix, commit: "nope" }, 5, asDev).error).toMatch(/names the new commit/);
  });

  it("a second release-cut is refused (the by-hand workaround), pointing at release fix", () => {
    const state = approvedCut();
    const again = run(
      state,
      { op: "release-cut", batch: 1, branch: "release/b1-x", commit: NEW },
      5,
      asDev,
    );
    expect(again.error).toContain("items release fix 1 --at <sha>");
  });
});

describe("the helper-question wake and escalations agree with needsList", () => {
  const asHelper = { actor: HELPER, role: "helper" };
  const card = (over = {}) => ({
    op: "comment",
    item: 1,
    kind: "question",
    type: "question",
    text: "Which layout?",
    options: ["A: go with A", "B: go with B"],
    rec: "A",
    changes: "What happens next",
    by: "agent",
    ...over,
  });
  const block = {
    op: "block",
    item: 1,
    kind: "question",
    type: "question",
    text: "Which machine?",
    options: ["One: go with one", "Two: go with two"],
    rec: "One",
    changes: "What happens next",
  };
  const withItem = () =>
    step(emptyItems(), { op: "create", title: "Fleet audit" }, 0, asRigo).state;
  /** The wake for `body` (just applied, giving `result`) and whether needsList lists it. */
  function wakeAndList(result, body, minute) {
    const { state } = result;
    const item = state.items[0];
    planHelperWake(state, { ...body, by: "agent" }, item, {
      at: at(minute),
      id: `wake-${minute}`,
      actor: HELPER,
      owner: DEV,
      comment: result.comment ?? null,
    });
    const id =
      body.op === "block" ? `${DEV}:${item.id}` : `${DEV}:${item.id}:q-${result.comment.id}`;
    const listed = needsList({ [DEV]: state }, new Map(), Date.parse(at(minute))).needs.some(
      (need) => need.id === id,
    );
    return { wake: state.phoneWakes.at(-1).text, listed };
  }
  const claimsListed = (wake) => wake.includes("went straight to Rigo's Needs you");

  it("(a) a post-release helper card before the deploy isn't listed, and the wake says so", () => {
    const body = card({ type: "post-release" });
    const result = step(withItem(), body, 1, asHelper);
    const { wake, listed } = wakeAndList(result, body, 2);
    expect(listed).toBe(false);
    expect(claimsListed(wake)).toBe(false);
    expect(wake).toContain("NOT on Rigo's Needs you (it is post-release");
  });

  it("(b) a helper question block on a Done item is listed, and the wake says so", () => {
    const done = step(withItem(), { op: "status", item: 1, status: "done" }, 1, asRigo).state;
    const result = step(done, block, 2, asHelper);
    const { wake, listed } = wakeAndList(result, block, 3);
    expect(listed).toBe(true);
    expect(claimsListed(wake)).toBe(true);
  });

  it("escalating a routed block on a held item takes the item off hold, so Rigo sees it", () => {
    // Rules off: the helper's block goes to the dev thread first, so the item may be parked.
    let state = step(withItem(), block, 1, { actor: HELPER }).state;
    expect(state.items[0].blocked.routed).toBe(HELPER);
    state = step(state, { op: "status", item: 1, status: "waiting", reason: "next week" }, 2).state;
    expect(needs(state)).toEqual([]);
    state = step(state, { op: "escalate", item: 1, question: "block" }, 3).state;
    expect(state.items[0].status).toBe("test");
    expect(needs(state)).toHaveLength(1);
  });

  it("escalating a routed card on a held item does the same", () => {
    const asked = step(withItem(), card(), 1, { actor: HELPER });
    let { state } = asked;
    state = step(state, { op: "status", item: 1, status: "waiting", reason: "on IT" }, 2).state;
    state = step(state, { op: "escalate", item: 1, question: asked.comment.id }, 3).state;
    expect(state.items[0].status).toBe("test");
    expect(needs(state)).toHaveLength(1);
  });

  it("every wake's claim matches needsList across the cases", () => {
    const cases = [
      ["rules on, card", withItem, card(), asHelper],
      ["rules on, block", withItem, block, asHelper],
      ["rules off, card (routed)", withItem, card(), { actor: HELPER }],
      ["rules off, block (routed)", withItem, block, { actor: HELPER }],
      ["post-release card", withItem, card({ type: "post-release" }), asHelper],
      [
        "card on a waiting item",
        () =>
          step(withItem(), { op: "status", item: 1, status: "waiting", reason: "x" }, 0, asRigo)
            .state,
        card(),
        asHelper,
      ],
      [
        "card on a parked item",
        () =>
          step(withItem(), { op: "status", item: 1, status: "parked", reason: "x" }, 0, asRigo)
            .state,
        card(),
        asHelper,
      ],
      [
        "card on a done item",
        () => step(withItem(), { op: "status", item: 1, status: "done" }, 0, asRigo).state,
        card(),
        asHelper,
      ],
      [
        "block on a done item",
        () => step(withItem(), { op: "status", item: 1, status: "done" }, 0, asRigo).state,
        block,
        asHelper,
      ],
      [
        "card on a stashed item",
        () => {
          const state = withItem();
          state.items[0].stashed = true;
          return state;
        },
        card(),
        asHelper,
      ],
    ];
    for (const [name, make, body, who] of cases) {
      const result = step(make(), body, 1, who);
      const { wake, listed } = wakeAndList(result, body, 2);
      expect({ name, claims: claimsListed(wake) }).toEqual({ name, claims: listed });
      // A wake that doesn't claim the list says it isn't there.
      if (!listed) expect(wake).toContain("NOT on Rigo's Needs you");
    }
  });
});
