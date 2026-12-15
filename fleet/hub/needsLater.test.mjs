import { describe, expect, it } from "vite-plus/test";

import { needSnoozeBody, needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const at = (minute) => `2026-12-14T10:${String(minute).padStart(2, "0")}:00.000Z`;
const apply = (state, body, minute, by) =>
  changeItems(state, body, { at: at(minute), by, id: `x${minute}` });
const agent = (state, body, minute) => {
  const result = apply(state, body, minute, "agent");
  if (result.error) throw new Error(result.error);
  return result.state;
};
const rigo = (state, body, minute) => {
  const result = apply(state, body, minute, "Rigo");
  if (result.error) throw new Error(result.error);
  return result.state;
};

/** One chat with one of each Needs you entry: a block, an Agent asks question, a chat ask, a batch. */
function everyKind() {
  let s = agent(emptyItems(), { op: "create", title: "Bid split" }, 1);
  s = agent(
    s,
    {
      op: "block",
      type: "blocking",
      item: 1,
      kind: "question",
      text: "Trade or %?",
      options: ["Trade: go with Trade", "%: go with %"],
      rec: "Trade",
      changes: "What happens next",
    },
    2,
  );
  s = agent(
    s,
    {
      op: "ask-general",
      type: "question",
      text: "Push to production?",
      options: ["Push now: go with Push now", "Wait: go with Wait"],
      rec: "Push now",
      changes: "What happens next",
    },
    3,
  );
  s = agent(s, { op: "chat-asks", questions: ["Merge PR #12?"] }, 4);
  s = agent(s, { op: "release-propose", items: [1], summary: "Bid split" }, 5);
  return s;
}

const LATER = "2026-12-14T11:10:00.000Z";
const before = Date.parse("2026-12-14T11:00:00.000Z");
const after = Date.parse("2026-12-14T11:11:00.000Z");

describe("#108: Later on every Needs you entry", () => {
  it("takes each entry type off the list until its time, lists it under later, then brings it back", () => {
    let s = everyKind();
    const shown = needsList({ t: s }, new Map(), before).needs;
    expect(shown).toHaveLength(4);
    for (const need of shown) s = rigo(s, needSnoozeBody(need, LATER), 10);

    const held = needsList({ t: s }, new Map(), before);
    expect(held.needs).toEqual([]);
    expect(held.snoozed).toBe(4);
    expect(held.later.map((need) => need.until)).toEqual(Array(4).fill(LATER));
    expect(held.later.map((need) => need.id).toSorted()).toEqual(
      shown.map((need) => need.id).toSorted(),
    );
    // The phone gets the same list to open from its "N snoozed".
    expect(needsView({ t: s }, new Map(), [], before).later).toHaveLength(4);

    const back = needsList({ t: s }, new Map(), after);
    expect(back.needs).toHaveLength(4);
    expect(back.later).toEqual([]);
  });

  it("brings an entry back early when Rigo snoozes it until now", () => {
    let s = everyKind();
    const batch = needsList({ t: s }, new Map(), before).needs.find((need) => need.batch);
    s = rigo(s, needSnoozeBody(batch, LATER), 10);
    expect(needsList({ t: s }, new Map(), before).needs.some((need) => need.batch)).toBe(false);
    s = rigo(s, needSnoozeBody(batch, at(11)), 11);
    expect(needsList({ t: s }, new Map(), before).needs.some((need) => need.batch)).toBe(true);
  });

  it("snoozes a failed deploy, and only Rigo snoozes a batch or a deploy", () => {
    let s = agent(emptyItems(), { op: "create", title: "A" }, 1);
    s = agent(s, { op: "release-propose", items: [1], summary: "A" }, 2);
    expect(apply(s, { op: "release-snooze", batch: 1, until: LATER }, 3, "agent").error).toMatch(
      /Only Rigo/,
    );
    s = rigo(s, { op: "release-approve", batch: 1 }, 3);
    s = agent(s, { op: "deploy-start" }, 4);
    s = agent(s, { op: "deploy-failed", text: "build broke" }, 5);
    const failed = needsList({ t: s }, new Map(), before).needs.find((need) => need.deploy);
    expect(needSnoozeBody(failed, LATER)).toEqual({
      op: "deploy-snooze",
      deploy: failed.deploy,
      until: LATER,
    });
    expect(apply(s, needSnoozeBody(failed, LATER), 6, "agent").error).toMatch(/Only Rigo/);
    s = rigo(s, needSnoozeBody(failed, LATER), 6);
    expect(needsList({ t: s }, new Map(), before)).toMatchObject({ needs: [], snoozed: 1 });
    expect(needsList({ t: s }, new Map(), after).needs).toHaveLength(1);
  });

  it("refuses to snooze a batch Rigo already decided", () => {
    let s = agent(emptyItems(), { op: "create", title: "A" }, 1);
    s = agent(s, { op: "release-propose", items: [1], summary: "A" }, 2);
    s = rigo(s, { op: "release-decline", batch: 1 }, 3);
    expect(apply(s, { op: "release-snooze", batch: 1, until: LATER }, 4, "Rigo").error).toMatch(
      /declined/,
    );
  });
});
