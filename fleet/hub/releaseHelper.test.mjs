// #84: a release helper deploys the batch its dev thread handed it; Rigo and the dev thread hear
// when it's live. #85: a failed card goes back to the helper that built the item.
import { describe, expect, it } from "vite-plus/test";

import { proposed } from "./fixtures/releases.mjs";
import { needsList } from "./needs.mjs";
import { releaseHandoffs } from "./releaseBatches.mjs";
import { planFailedCardWake } from "./stalls.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems, itemsView } from "./workItems.mjs";

const DEV = "dev-thread-1";
const HELPER = "release-helper-7";
const OTHER = "some-other-chat-3";
const NOW_MS = Date.parse("2026-12-10T12:00:00.000Z");
const at = (time) => `2026-12-10T${time}.000Z`;
const run = (state, body, time, by = "Rigo", actor = DEV) =>
  changeItems(state, body, { at: at(time), by, id: `x${time}`, actor, owner: DEV });
const step = (...args) => {
  const result = run(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};

/** Two items, #1 passed and merged by a helper at abc1234; batch #1 (#1) approved and cut. */
function approvedCut() {
  let state = emptyItems();
  state = step(state, { op: "create", title: "Header" }, "09:00:00");
  state = step(state, { op: "create", title: "Footer" }, "09:00:01");
  state.items[0].mergeWakes = [{ at: at("09:00:02"), sha: "abc1234def" }];
  state = step(state, { op: "status", item: 1, status: "done" }, "09:00:03");
  state = proposed(state, [1], at("10:00:00"), { summary: "Header", by: DEV });
  state = step(state, { op: "release-approve", batch: 1 }, "10:01:00");
  return step(
    state,
    {
      op: "release-cut",
      batch: 1,
      branch: "release/b1-x",
      commit: "feed1234beef",
      from: "aaaa111",
    },
    "10:02:00",
    "agent",
  );
}
const hand = (state, helper = HELPER) =>
  step(state, { op: "release-hand", batch: 1, helper }, "10:03:00", "agent");

describe("#84: the dev thread hands an approved batch to a release helper", () => {
  it("records the helper on the batch; only the dev thread hands, only an approved, cut batch", () => {
    const state = hand(approvedCut());
    expect(itemsView(state).batches[0].releaseHelper).toMatchObject({ thread: HELPER, by: DEV });
    expect(itemsView(state).batches[0].log.at(-1).what).toBe("handed to release helper");
    // Rigo doesn't hand; a helper can't hand itself one; the dev thread can't hand to itself.
    expect(
      run(approvedCut(), { op: "release-hand", batch: 1, helper: HELPER }, "10:03:00").error,
    ).toMatch(/dev thread hands/);
    expect(
      run(
        approvedCut(),
        { op: "release-hand", batch: 1, helper: HELPER },
        "10:03:00",
        "agent",
        HELPER,
      ).error,
    ).toMatch(/helper never/);
    expect(
      run(approvedCut(), { op: "release-hand", batch: 1, helper: DEV }, "10:03:00", "agent").error,
    ).toMatch(/another chat/);
    expect(run(approvedCut(), { op: "release-hand", batch: 1 }, "10:03:00", "agent").error).toMatch(
      /--helper/,
    );
  });

  it("refuses a batch that isn't approved, or isn't cut yet", () => {
    let waiting = emptyItems();
    waiting = step(waiting, { op: "create", title: "Header" }, "09:00:00");
    waiting = proposed(waiting, [1], at("10:00:00"), { summary: "H", by: DEV });
    expect(
      run(waiting, { op: "release-hand", batch: 1, helper: HELPER }, "10:01:00", "agent").error,
    ).toMatch(/proposed/);
    const uncut = step(waiting, { op: "release-approve", batch: 1 }, "10:01:00");
    expect(
      run(uncut, { op: "release-hand", batch: 1, helper: HELPER }, "10:02:00", "agent").error,
    ).toMatch(/release cut 1/);
  });

  it("the handed helper starts, steps and finishes that batch's deploy; another chat can't", () => {
    let state = hand(approvedCut());
    const batchId = itemsView(state).batches[0].id;
    // Another helper, or the handed one with no or another batch, is refused.
    expect(
      run(state, { op: "deploy-start", batch: batchId }, "10:04:00", "agent", OTHER).error,
    ).toMatch(/helper never deploys unless/);
    expect(run(state, { op: "deploy-start" }, "10:04:00", "agent", HELPER).error).toMatch(
      new RegExp(`--batch ${batchId}`),
    );
    expect(
      run(state, { op: "deploy-start", batch: "zz" }, "10:04:00", "agent", HELPER).error,
    ).toMatch(/the release you were handed/);
    state = step(
      state,
      { op: "deploy-start", batch: batchId, text: "cut" },
      "10:04:00",
      "agent",
      HELPER,
    );
    expect(itemsView(state).deploys[0]).toMatchObject({ status: "running", batch: batchId });
    state = step(state, { op: "deploy-step", text: "hub up" }, "10:05:00", "agent", HELPER);
    // #74 stays: the release helper never asks for a go-ahead.
    expect(
      run(state, { op: "deploy-wait", text: "migration", item: 1 }, "10:06:00", "agent", HELPER)
        .error,
    ).toMatch(/never asks for a go-ahead/);
    expect(run(state, { op: "deploy-done", text: "x" }, "10:06:00", "agent", OTHER).error).toMatch(
      /helper never deploys unless/,
    );
    state = step(state, { op: "deploy-done", text: "Header live" }, "10:07:00", "agent", HELPER);
    const view = itemsView(state);
    expect(view.deploys[0].status).toBe("done");
    expect(view.batches[0].status).toBe("used");
    expect(view.items[0].deployedAt).toBe(at("10:07:00"));
    // Used up: the helper can't start another deploy with it.
    expect(
      run(state, { op: "deploy-start", batch: batchId }, "10:08:00", "agent", HELPER).error,
    ).toMatch(/helper never deploys unless/);
  });

  it("the guard's view: the hub lists the batches handed to a chat, usable while unused", () => {
    const state = hand(approvedCut());
    const handoffs = releaseHandoffs({ [DEV]: state }, HELPER);
    expect(handoffs).toEqual([
      expect.objectContaining({
        devThread: DEV,
        number: 1,
        usable: true,
        release: expect.objectContaining({ branch: "release/b1-x", commit: "feed1234beef" }),
      }),
    ]);
    expect(releaseHandoffs({ [DEV]: state }, OTHER)).toEqual([]);
    expect(releaseHandoffs({ [DEV]: state }, undefined)).toEqual([]);
  });
});

describe("#84: once live, Rigo and the dev thread get a deployed notice", () => {
  const live = () => {
    let state = hand(approvedCut());
    const batchId = itemsView(state).batches[0].id;
    state = step(state, { op: "deploy-start", batch: batchId }, "10:04:00", "agent", HELPER);
    return step(state, { op: "deploy-done", text: "Header live" }, "10:07:00", "agent", HELPER);
  };

  it("a deploy that went live is a status-only update: it stays off Needs you", () => {
    const state = live();
    expect(needsList({ [DEV]: state }, new Map(), NOW_MS).needs).toEqual([]);
    // Only Rigo clears it.
    expect(run(live(), { op: "deploy-ack", deploy: "x" }, "10:08:00", "agent").error).toMatch(
      /Only Rigo/,
    );
  });

  it("older done deploys (no notice) never show", () => {
    const state = live();
    delete state.deploys[0].notice;
    expect(needsList({ [DEV]: state }, new Map(), NOW_MS).needs).toEqual([]);
  });

  it("the dev thread is woken with each item and its commit, and what to do next", () => {
    const wake = live().phoneWakes.find((entry) => entry.kind === "deployed");
    expect(wake.text).toContain(`release helper ${HELPER} reports release 1 live (release 1)`);
    expect(wake.text).toContain("Release: release/b1-x at feed1234be");
    expect(wake.text).toContain("- #1 Header: merged at abc1234def");
    expect(wake.text).toContain("items release cleanup 1");
  });

  it("the dev thread deploying itself isn't woken about its own deploy, and Needs you stays clear", () => {
    let state = approvedCut();
    state = step(state, { op: "deploy-start" }, "10:04:00", "agent");
    state = step(state, { op: "deploy-done", text: "live" }, "10:05:00", "agent");
    expect((state.phoneWakes ?? []).some((wake) => wake.kind === "deployed")).toBe(false);
    expect(needsList({ [DEV]: state }, new Map(), NOW_MS).needs).toHaveLength(0);
  });
});

describe("#85: a failed card goes back to the helper that built the item", () => {
  const BUILDER = "helper-builder-5";
  const built = () => {
    let state = emptyItems();
    state = step(state, { op: "create", title: "Header" }, "09:00:00");
    state = step(
      state,
      { op: "progress", item: 1, stage: "building", text: "on it" },
      "09:01:00",
      "agent",
      BUILDER,
    );
    state = step(
      state,
      {
        op: "comment",
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        item: 1,
        text: "Open Home; the header sits above the list",
        pass: "No overlap",
      },
      "09:30:00",
      "agent",
    );
    return state;
  };
  const failCard = (state, text = "Still overlaps on the phone.\nSee the picture.") => {
    const card = state.items[0].comments.find((comment) => comment.kind === "test");
    return run(
      state,
      {
        op: "result",
        item: 1,
        test: card.id,
        outcome: "fail",
        text,
        images: ["0123456789abcdef01234567.png"],
      },
      "10:00:00",
    );
  };

  it("records the helper chat from its check-ins (not the dev thread's own writes)", () => {
    const state = built();
    expect(itemsView(state).items[0].helper).toMatchObject({
      thread: BUILDER,
      since: at("09:01:00"),
    });
    // A new helper takes over: the old one is kept as history.
    const next = step(
      state,
      { op: "progress", item: 1, stage: "building", text: "fixing" },
      "11:00:00",
      "agent",
      "helper-fresh-6",
    );
    expect(next.items[0].helper.thread).toBe("helper-fresh-6");
    expect(next.items[0].pastHelpers.map((h) => h.thread)).toEqual([BUILDER]);
  });

  it("the dev thread's wake names that helper's chat with the whole note and screenshots", () => {
    const result = failCard(built(), `Still overlaps. ${"x".repeat(1500)}`);
    expect(
      planFailedCardWake(
        result.state,
        { op: "result", outcome: "fail" },
        result.item,
        result.comment,
        {
          at: at("10:00:00"),
          id: "w1",
          helperChat: { title: "#1 Header fix", machine: "HP-ENVY", archived: false },
        },
      ),
    ).toBe(true);
    const wake = result.state.phoneWakes.at(-1);
    expect(wake.kind).toBe("failed-card");
    expect(wake.text).toContain("Review: Open Home; the header sits above the list");
    expect(wake.text).toContain("Passing looks like: No overlap");
    expect(wake.text).toContain(`His note: Still overlaps. ${"x".repeat(1500)}`);
    expect(wake.text).toContain("Screenshots: 0123456789abcdef01234567.png");
    expect(wake.text).toContain(`Built by helper chat ${BUILDER} "#1 Header fix" on HP-ENVY`);
    expect(wake.text).toContain("items brief 1 --fix");
    // The usual changes wake points at it instead of repeating a cut-off note.
    expect(result.state.items[0].changes.at(-1).what).toContain("failed-card message");
  });

  it("#214: it reads as Needs changes and the fix comes back as a new review on the same item", () => {
    const result = failCard(built());
    const card = result.state.items[0].comments.find((comment) => comment.kind === "test");
    planFailedCardWake(
      result.state,
      { op: "result", outcome: "fail" },
      result.item,
      result.comment,
      {
        at: at("10:00:00"),
        id: "w1",
        helperChat: { title: "#1 Header fix", archived: false },
      },
    );
    const { text } = result.state.phoneWakes.at(-1);
    expect(text).toContain("marked his review of #1 Header Needs changes");
    expect(text).toContain("Review: Open Home; the header sits above the list");
    expect(text).toContain(`items brief 1 --fix`);
    expect(text).toContain(`--replace ${card.id}`);
  });

  it("a helper chat that's gone or archived is said so: brief a fresh helper with the history", () => {
    for (const helperChat of [null, { title: "old", archived: true }]) {
      const result = failCard(built());
      planFailedCardWake(
        result.state,
        { op: "result", outcome: "fail" },
        result.item,
        result.comment,
        {
          at: at("10:00:00"),
          id: "w1",
          helperChat,
        },
      );
      expect(result.state.phoneWakes.at(-1).text).toMatch(
        /which is (archived|gone \(no machine reports it\))\. Brief a fresh helper with the history/,
      );
    }
  });

  it("no wake for a pass, or for an item no helper built", () => {
    const state = built();
    const card = state.items[0].comments.find((comment) => comment.kind === "test");
    const passed = run(
      state,
      { op: "result", item: 1, test: card.id, outcome: "pass" },
      "10:00:00",
    );
    expect(
      planFailedCardWake(
        passed.state,
        { op: "result", outcome: "pass" },
        passed.item,
        passed.comment,
        {
          at: at("10:00:00"),
          id: "w",
        },
      ),
    ).toBe(false);
    let own = emptyItems();
    own = step(own, { op: "create", title: "Header" }, "09:00:00");
    own = step(
      own,
      {
        op: "comment",
        kind: "test",
        item: 1,
        text: "Check",
        build: "abc1234",
        preview: "http://localhost:5173/",
      },
      "09:30:00",
      "agent",
    );
    const ownCard = own.items[0].comments[0];
    const failed = run(
      own,
      { op: "result", item: 1, test: ownCard.id, outcome: "fail", text: "no" },
      "10:00:00",
    );
    expect(
      planFailedCardWake(
        failed.state,
        { op: "result", outcome: "fail" },
        failed.item,
        failed.comment,
        {
          at: at("10:00:00"),
          id: "w",
        },
      ),
    ).toBe(false);
  });
});
