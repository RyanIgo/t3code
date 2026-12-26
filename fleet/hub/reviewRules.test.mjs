import { describe, expect, it } from "vite-plus/test";

import { offTopic, reviewGap } from "./reviewRules.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const PROOF = {
  id: "p1",
  kind: "proof",
  level: "e2e",
  images: ["a.png"],
  text: "Walked the flow",
};
const item = (comments = [PROOF], title = "Parked counties can be restored") => ({
  id: "i1",
  number: 1,
  title,
  comments,
});
const JUDGE = "Whether a restored county reads clearly in the list";

describe("review cards ask for judgment (#217)", () => {
  it("needs the agent's end-to-end proof with pictures first", () => {
    expect(reviewGap(item([]), { text: "Look at the county list", judge: JUDGE })).toMatch(
      /Prove it works first/,
    );
    expect(
      reviewGap(item([{ ...PROOF, images: [] }]), { text: "Look at it", judge: JUDGE }),
    ).toMatch(/Prove it works first/);
  });

  it("leads with one sentence of what he is judging", () => {
    expect(reviewGap(item(), { text: "Look at the county list" })).toMatch(/--judge/);
    expect(
      reviewGap(item(), { text: "Look at the county list", judge: "Two. Sentences here." }),
    ).toMatch(/one short sentence/);
  });

  it.each([
    "Restored county list\n1. Park it\n2. Open History\n3. Restore brings it back",
    "On Files moved, check the Needs a look section, then pick 30 d",
    "Parked counties\n1. Open the list\n2. Click Restore → the county appears",
  ])("refuses click-checks: %s", (text) => {
    expect(reviewGap(item(), { text, judge: JUDGE })).toMatch(/judgment, not clicks/);
  });

  it("takes one Open line and what to look at", () => {
    const text =
      "Restored counties in the list\n1. Open Charleston's county list\n2. Look at how a restored county reads next to the others";
    expect(reviewGap(item(), { text, judge: JUDGE })).toBeNull();
  });

  it("refuses a second Open line", () => {
    const text = "Counties\n1. Open the list\n2. Open History\n3. Look at the restored county";
    expect(reviewGap(item(), { text, judge: JUDGE })).toMatch(/One "Open/);
  });

  it("refuses a card about something other than its item", () => {
    expect(offTopic("Clean up the code base", "Whether a restored parked county reads well")).toBe(
      true,
    );
    expect(
      reviewGap(item([PROOF], "Clean up the code base"), {
        text: "Parked county\n1. Look at how it reads",
        judge: "Whether a restored parked county reads well",
      }),
    ).toMatch(/shares nothing with its item/);
    expect(offTopic("Parked counties can be restored", JUDGE)).toBe(false);
  });

  it("the hub refuses a click-check card only with the flag on", () => {
    const made = changeItems(
      emptyItems(),
      { op: "create", type: "fix", title: "Parked counties can be restored" },
      { at: "2026-12-26T10:00:00.000Z", by: "agent", id: "c1" },
    );
    const card = {
      op: "comment",
      item: 1,
      kind: "test",
      text: "Counties\n1. Park it\n2. Restore brings it back",
      build: "abc1234",
      preview: "https://zbook.example.ts.net:8740/repos/x?item=1",
    };
    const ctx = (hubFlags) => ({ at: "2026-12-26T10:01:00.000Z", by: "agent", id: "t1", hubFlags });
    expect(changeItems(made.state, card, ctx({ lessons217: true })).error).toMatch(
      /Prove it works first/,
    );
    expect(changeItems(made.state, card, ctx({})).error ?? "").not.toMatch(/Prove it works/);
  });
});
