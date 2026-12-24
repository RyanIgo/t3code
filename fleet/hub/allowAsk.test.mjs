import { describe, expect, it } from "vite-plus/test";

import { linkGap, namedLinks, prAskGap } from "./allowAsk.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

// Allow / Decline asks carry the item, the agent's reason, why it needs
// Rigo's OK, what each answer does and links; a question naming a page or a PR links it.
const DEV = "dev-thread-0001";
const REPO = "cfevans/sharepoint-connector";
const at = (minute) => `2026-12-15T17:${String(minute).padStart(2, "0")}:00.000Z`;

function run(state, body, minute, role, extra = {}) {
  return changeItems(state, body, {
    at: at(minute),
    by: role === "rigo" ? "Rigo" : "agent",
    id: `x${minute}`,
    actor: role === "rigo" ? null : DEV,
    owner: DEV,
    role,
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
    // An ask filed before the rules: no reason, no choices (as today's older entries are).
    const old = run(withItem(), { ...markLive, why: "x" }, 1, "dev", { proof: unchecked });
    const { id, text, at: askedAt, answeredAt, options, pending } = old.state.chatAsks[0];
    old.state.chatAsks = [{ id, text, at: askedAt, answeredAt, options, pending }];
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
    const body = { ...markLive, why: "Rigo approved that page." };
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
  });

  it.each([
    ["the mockup", "a mockup"],
    ["PR 12", "PR #12"],
    ["the PR", "a PR"],
    ["the artifact", "an artifact"],
  ])("names %s", (words, what) => {
    expect(linkGap([`Ship ${words} as it is?`])).toMatch(new RegExp(`names ${what}`));
  });

  it("builds a commit's link from the repo; without a repo it asks for one", () => {
    expect(linkGap(["Revert commit 3c36379?"], { repo: REPO })).toBeNull();
    expect(linkGap(["Revert commit 3c36379?"])).toMatch(/commit 3c36379/);
    expect(namedLinks(["live at b9e8673"], { repo: REPO }).built).toEqual([
      { label: "Commit b9e8673", url: `https://github.com/${REPO}/commit/b9e8673` },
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
      /names commit 3c36379/,
    );
  });
});

describe("a page to review needs its link; an app screen called a page doesn't", () => {
  it("passes screen names and still refuses an unlinked page to review", () => {
    const screens = [
      "Approve batch #40 (items #129, #162: Work Items page and three hub pages fit the left half of the screen)?",
      "Move the Machines page link onto the repo page and the settings page?",
    ];
    for (const ask of screens) expect(linkGap([ask], { items: [129, 162] })).toBeNull();
    for (const ask of [
      "See the alignment page before I build?",
      "Is the review page right?",
      "Does this page read well?",
      "Approve the hub page for the new header?",
    ]) {
      expect(linkGap([ask])).toMatch(/doesn't link it/);
      expect(linkGap([`${ask} https://t3-hub.example/a/41b787b4cf1c`])).toBeNull();
    }
  });
});

describe("a thing named by its number or sha needs the link to that one", () => {
  it("a list after the noun names every number in it", () => {
    const ask = "Should release batch #28 include items #156, #157 and #158?";
    expect(namedLinks([ask], { items: [156, 157, 158] }).items).toEqual([156, 157, 158]);
    expect(linkGap([ask], { items: [156, 157] })).toMatch(/names item #158/);
    expect(
      namedLinks(["Merge PRs #41 and #42?"], { repo: REPO }).built.map((link) => link.label),
    ).toEqual(["PR #41", "PR #42"]);
    // A bare number after an item list is not an item.
    expect(namedLinks(["Park item #2, 3 hours left?"], { items: [2] }).items).toEqual([2]);
  });

  it("PR #42 with only PR 41's link is refused; with its own it passes", () => {
    const pr41 = "https://github.com/cfevans/x/pull/41";
    expect(linkGap([`Merge PR #42 now? ${pr41}`])).toMatch(/names PR #42 .*\/pull\/42/);
    expect(linkGap(["Merge PR #42 now? https://github.com/cfevans/x/pull/42"])).toBeNull();
    // With the repo known the hub links it itself.
    expect(namedLinks([`Merge PR #42 now? ${pr41}`], { repo: REPO }).built).toEqual([
      { label: "PR #42", url: `https://github.com/${REPO}/pull/42` },
    ]);
  });

  it("a commit sha with another commit's link is refused", () => {
    const other = "https://github.com/cfevans/x/commit/1111111aaa";
    expect(linkGap([`Revert 3c36379? ${other}`])).toMatch(/names commit 3c36379/);
    expect(linkGap(["Revert 3c36379? https://github.com/cfevans/x/commit/3c36379"])).toBeNull();
  });

  it("issue #N needs its issue link; item #N must be one of this chat's and gets linked", () => {
    expect(linkGap(["Close issue #7? https://github.com/cfevans/x/issues/8"])).toMatch(
      /names issue #7/,
    );
    expect(linkGap(["Close issue #7? https://github.com/cfevans/x/issues/7"])).toBeNull();
    expect(linkGap(["Park item #5?"], { items: [1, 2] })).toMatch(/names item #5/);
    expect(namedLinks(["Park item #2?"], { items: [1, 2] }).items).toEqual([2]);
  });

  it("an item named in a question shows as a link on Needs you", () => {
    let state = run(emptyItems(), { op: "create", title: "Search" }, 0, "rigo").state;
    state = run(
      state,
      {
        op: "ask-general",
        type: "question",
        text: "Ship item #1 today?",
        options: ["Yes: ship it today", "No: wait for Friday"],
        rec: "Yes",
        changes: "When search ships",
      },
      1,
      "dev",
    ).state;
    const chats = new Map([[DEV, { environmentId: "env1", title: "Dev" }]]);
    const need = needsList({ [DEV]: state }, chats, Date.parse(at(5))).needs.find(
      (entry) => entry.text === "Ship item #1 today?",
    );
    expect(need.links).toEqual([{ label: "Item #1", url: `/env1/${DEV}?item=1` }]);
  });

  it("a flag id or a chat's id isn't taken for a commit", () => {
    expect(linkGap(["Turn on flag 0123456789ab for everyone?"])).toBeNull();
    expect(linkGap(["Answer chat fff682e6-cfd5-4bc1-956c-9b3b3d7c5048?"])).toBeNull();
  });
});

describe("#208: no question asks Rigo to merge or review a PR", () => {
  const PR = "https://github.com/cfevans/cfe-precon/pull/31";
  const ask = (text, options = ["Merge: merge it", "Wait: hold it"]) => ({
    op: "comment",
    item: 1,
    kind: "question",
    type: "question",
    text,
    options,
    rec: options[0].split(":")[0],
    changes: "What happens next",
  });

  it("finds a merge or review ask about a PR, by number or by link", () => {
    expect(prAskGap([`Merge PR #31? ${PR}`])).toMatch(/Rigo doesn't review or merge PRs/);
    expect(prAskGap([`Ready for your review: ${PR}`])).toMatch(/merge it yourself/);
    expect(prAskGap(["Review and merge the pull request for the leveling sheet?"])).not.toBeNull();
    expect(prAskGap([`Turn the Recommendations tab on for everyone? (${PR})`])).toBeNull();
    expect(prAskGap(["Merge the two lists into one screen?"])).toBeNull();
  });

  it("the hub refuses one with its flag on, and lets it through with it off", () => {
    const state = withItem();
    const body = ask(`Merge PR #31? ${PR}`);
    const on = run(state, body, 1, null, { hubFlags: { charterFixes: true } });
    expect(on.error).toMatch(/Rigo doesn't review or merge PRs/);
    expect(run(state, body, 1, null).error).toBeUndefined();
    const fine = run(
      state,
      ask(`Turn it on for everyone? ${PR}`, ["Yes: on", "No: off"]),
      1,
      null,
      {
        hubFlags: { charterFixes: true },
      },
    );
    expect(fine.error).toBeUndefined();
  });
});
