// Another chat's `items note … --nudge` on a stuck item wakes the chat that owns it, once.
// Before, nothing but Rigo, a helper or the auditor could wake a chat, so an item left at Test
// with nothing for Rigo sat until he noticed it.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { planNudgeWake } from "./stalls.mjs";
import { changeItems, setAnswersClose } from "./workItems.mjs";

const OWNER = "precon-dev-thread";
const SWEEP = "dev-platform-helper";
const at = (hour) => `2026-12-26T${String(hour).padStart(2, "0")}:00:00.000Z`;
const stuck = (over = {}) => ({
  version: 3,
  humanVersion: 1,
  toldVersion: 3,
  agentSeen: 3,
  items: [
    {
      id: "wi_4",
      number: 4,
      title: "Bids tab uploads: PDF only",
      status: "waiting",
      flagged: true,
      images: [],
      comments: [],
      ...over,
    },
  ],
});
const nudge = { op: "comment", item: 4, kind: "note", text: "Post the test card now", nudge: true };

const write = (state, body, hour, actor = SWEEP) => {
  const result = changeItems(state, body, {
    at: at(hour),
    by: "agent",
    id: `w${hour}`,
    actor,
    owner: OWNER,
  });
  if (result.error) throw new Error(result.error);
  const woke = planNudgeWake(result.state, { ...body, by: "agent" }, result.item, {
    at: at(hour),
    id: `w${hour}`,
    actor,
    owner: OWNER,
  });
  return { state: result.state, woke };
};

beforeEach(() => setAnswersClose(true));
afterEach(() => setAnswersClose(false));

describe("a nudge from another chat", () => {
  it("lands as a note and wakes the owning chat once with the next step", () => {
    const { state, woke } = write(stuck(), nudge, 1);
    expect(woke).toBe(true);
    expect(state.items[0].comments.at(-1)).toMatchObject({ kind: "note", by: "agent" });
    // The nudging chat isn't building it: the owner's notes don't go to it.
    expect(state.items[0].helper).toBeUndefined();
    expect(state.phoneWakes).toHaveLength(1);
    expect(state.phoneWakes[0].text).toContain("#4 Bids tab uploads: PDF only");
    expect(state.phoneWakes[0].text).toContain("Post the test card now");
    // Again within 12 hours: the note lands, no second wake.
    const again = write(state, nudge, 5);
    expect(again.woke).toBe(false);
    expect(again.state.phoneWakes).toHaveLength(1);
    expect(write(again.state, nudge, 14).woke).toBe(true);
  });

  it("not a plain note, the owner's own, or a done item", () => {
    const plain = { ...nudge };
    delete plain.nudge;
    expect(write(stuck(), plain, 1).woke).toBe(false);
    expect(write(stuck(), nudge, 1, OWNER).woke).toBe(false);
    expect(write(stuck({ status: "done" }), nudge, 1).woke).toBe(false);
  });
});
