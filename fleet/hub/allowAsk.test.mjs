import { describe, expect, it } from "vite-plus/test";

import { commitLinks, linkGap } from "./allowAsk.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

// Allow / Decline asks (hub flag allowAsks) carry the item, the agent's reason, why it needs
// Rigo's OK, what each answer does and links; a question naming a page or a PR links it.
const DEV = "dev-thread-0001";
const REPO = "cfevans/sharepoint-connector";
const at = (minute) => `2026-12-15T17:${String(minute).padStart(2, "0")}:00.000Z`;
const flags = { allowAsks: true };

function run(state, body, minute, role, extra = {}) {
  return changeItems(state, body, {
    at: at(minute),
    by: role === "rigo" ? "Rigo" : "agent",
    id: `x${minute}`,
    actor: role === "rigo" ? null : DEV,
    owner: DEV,
    role,
    hubFlags: flags,
    repo: REPO,
    ...extra,
  });
}

/** Item #9 on the dev thread, with its flag on (so marking it live is the dev thread's ask). */
function withItem() {
  let state = run(
    emptyItems(),
    { op: "create", title: "Remove the node_modules link" },
    0,
    "rigo",
  ).state;
  state.record = "SharePoint connector|dev";
  return state;
}
const unchecked = {
  error: "no health page or production branch says what's live",
  unchecked: true,
};
const markLive = { op: "flag", item: 1, live: "b9e8673" };

describe("Allow / Decline asks say what is being allowed and why", () => {
  it("refuses an ask without the agent's reason, and says how to give it", () => {
    const result = run(withItem(), markLive, 1, "dev", { proof: unchecked });
    expect(result.error).toMatch(/--why/);
  });

  it("carries the item, the reason, why it needs his OK, each answer, the pick and links", () => {
    const { state, pending } = run(
      withItem(),
      { ...markLive, why: "The fix shipped in this morning's deploy.", rec: "Allow" },
      1,
      "dev",
      { proof: unchecked },
    );
    expect(pending.text).toBe("Allow? Mark #1 Remove the node_modules link live at b9e8673");
    expect(pending.why).toMatch(/^The fix shipped in this morning's deploy\. Marking it live/);
    expect(pending.why).toMatch(/couldn't confirm that build itself \(no health page/);
    expect(pending.rec).toBe("Allow");
    expect(pending.choices).toEqual([
      expect.objectContaining({ label: "Allow", does: expect.stringMatching(/as shipped/) }),
      expect.objectContaining({ label: "Decline", does: expect.stringMatching(/nothing changes/) }),
    ]);
    expect(pending.links).toEqual([
      { label: "Commit b9e8673", url: `https://github.com/${REPO}/commit/b9e8673` },
    ]);
    // The op runs as before when he allows it: the reason isn't part of it.
    expect(pending.pending.body).toEqual(markLive);
    // On Needs you and the phone's Answer tab, with the item it's about.
    const [need] = needsList({ [DEV]: state }, new Map(), Date.parse(at(5))).needs;
    expect(need).toMatchObject({
      item: { number: 1 },
      why: pending.why,
      rec: "Allow",
      choices: pending.choices,
      links: pending.links,
    });
    const [ask] = needsView({ [DEV]: state }, new Map(), [], Date.parse(at(5)), {}, new Map(), [], {
      clean: true,
    }).asks;
    expect(ask).toMatchObject({ item: { number: 1 }, why: pending.why, links: pending.links });
  });

  it("asking again with the reason rewrites an open ask in place", () => {
    // An ask from before the rules: no reason, no choices.
    const old = run(withItem(), markLive, 1, "dev", { proof: unchecked, hubFlags: {} });
    expect(old.pending.why).toBeUndefined();
    const again = run(old.state, { ...markLive, why: "It shipped this morning." }, 2, "dev", {
      proof: unchecked,
    });
    expect(again.pending.id).toBe(old.pending.id);
    expect(again.state.chatAsks).toHaveLength(1);
    expect(again.state.chatAsks[0].why).toMatch(/^It shipped this morning\./);
  });

  it("refuses one about an item that names a page with no link, until the reason links it", () => {
    let state = run(
      emptyItems(),
      { op: "create", title: "Procore and SharePoint two-way: alignment page before any code" },
      0,
      "rigo",
    ).state;
    const body = { ...markLive, why: "The page is approved." };
    expect(run(state, body, 1, "dev", { proof: unchecked }).error).toMatch(
      /names an alignment page and a page but doesn't link it/,
    );
    const linked = run(
      state,
      { ...body, why: "Rigo approved the page: https://t3-hub.example/a/41b787b4cf1c" },
      1,
      "dev",
      { proof: unchecked },
    );
    expect(linked.error).toBeUndefined();
    expect(linked.pending.links).toContainEqual({
      label: "Link",
      url: "https://t3-hub.example/a/41b787b4cf1c",
    });
    state = linked.state;
    expect(state.chatAsks).toHaveLength(1);
  });

  it("stays as before with the flag off", () => {
    const asked = run(withItem(), markLive, 1, "dev", { proof: unchecked, hubFlags: {} });
    expect(asked.pending.text).toMatch(/^Allow\? Mark #1 .* \(no health page/);
  });
});

describe("a question that names something to look at carries its link", () => {
  const ask = {
    op: "ask-general",
    type: "question",
    text: "Is the alignment page right before I build?",
    options: ["Yes: build it as the page shows", "No: I'll redo the page first"],
    rec: "Yes",
    changes: "Whether the build starts today",
  };

  it("refuses one without the link, naming what is missing", () => {
    expect(run(emptyItems(), ask, 1, "dev").error).toMatch(/alignment page.*doesn't link it/);
    expect(
      run(emptyItems(), { ...ask, text: `${ask.text} https://t3-hub.example/a/1` }, 1, "dev").error,
    ).toBeUndefined();
    // the flag off takes it as before
    expect(run(emptyItems(), ask, 1, "dev", { hubFlags: {} }).error).toBeUndefined();
  });

  it.each([
    ["the mockup", "a mockup"],
    ["PR 12", "a PR"],
    ["the artifact", "an artifact"],
  ])("names %s", (words, what) => {
    expect(linkGap([`Ship ${words} as it is?`])).toMatch(new RegExp(`names ${what}`));
  });

  it("builds a commit's link from the repo; without a repo it asks for one", () => {
    expect(linkGap(["Revert commit 3c36379?"], { repo: REPO })).toBeNull();
    expect(linkGap(["Revert commit 3c36379?"])).toMatch(/a commit/);
    expect(commitLinks("live at b9e8673", REPO)).toEqual([
      { sha: "b9e8673", url: `https://github.com/${REPO}/commit/b9e8673` },
    ]);
  });
});

describe("each thing a question names has its own link", () => {
  const question = (text) => ({
    op: "ask-general",
    type: "question",
    text,
    options: ["Yes: go ahead as it is", "No: change it first"],
    rec: "Yes",
    changes: "Whether the work goes ahead",
  });

  it("a question naming a commit the hub can link carries that link onto Needs you", () => {
    const { state } = run(emptyItems(), question("Revert commit 3c36379 before Friday?"), 1, "dev");
    const [need] = needsList({ [DEV]: state }, new Map(), Date.parse(at(5))).needs;
    expect(need.links).toEqual([
      { label: "Commit 3c36379", url: `https://github.com/${REPO}/commit/3c36379` },
    ]);
    const [ask] = needsView({ [DEV]: state }, new Map(), [], Date.parse(at(5))).asks;
    expect(ask.links).toEqual(need.links);
  });

  it("any URL isn't enough: a mockup needs its page, a PR its PR link", () => {
    const status = "https://status.example.com/incidents/12";
    expect(
      run(emptyItems(), question(`Ship the mockup as it is? ${status}`), 1, "dev").error,
    ).toMatch(/names a mockup but doesn't link it/);
    expect(
      run(emptyItems(), question("Ship the mockup? https://t3-hub.example/a/9f2c1d"), 1, "dev")
        .error,
    ).toBeUndefined();
    expect(run(emptyItems(), question(`Merge the PR now? ${status}`), 1, "dev").error).toMatch(
      /names a PR but doesn't link it/,
    );
    expect(
      run(
        emptyItems(),
        question("Merge the PR now? https://github.com/cfevans/sharepoint-connector/pull/12"),
        1,
        "dev",
      ).error,
    ).toBeUndefined();
    // A commit with no repo known needs its commit link, not the PR's.
    expect(linkGap(["Revert commit 3c36379? https://github.com/cfevans/x/pull/12"])).toMatch(
      /names a commit/,
    );
  });
});
