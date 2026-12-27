import { describe, expect, it } from "vite-plus/test";

import { nextLineOf, nextLineProblem, replyForAsks, stopHookDecision } from "./asksHook.mjs";

const THREAD = "thread-dev";
const on = (backed = false) => ({ on: true, backed });
const decide = (reply, extra = {}) =>
  stopHookDecision({ input: {}, threadId: THREAD, asks: [], reply, nextLine: on(), ...extra });

const REVIEW =
  "Done: the export is fixed.\n\nNext: test #12 Export drops alternates on the preview.";
const WORKING =
  "Started a helper.\n\n**Next:** #14 Bid grid: a helper is building it, you'll hear when it merges.";
const DONE =
  "All merged.\n\nNext: Our current work items are done. How would you like me to proceed?";

describe("the reply's Next line", () => {
  it("reads each of the three prompts from the last paragraph", () => {
    expect(nextLineOf(REVIEW)?.kind).toBe("review");
    expect(nextLineOf("Next: your test card for #12 is waiting")?.kind).toBe("review");
    expect(nextLineOf(WORKING)).toEqual({
      kind: "working",
      text: "#14 Bid grid: a helper is building it, you'll hear when it merges.",
    });
    expect(nextLineOf(`${DONE} Start #21 Export? (rec: yes)`)?.kind).toBe("done");
  });

  it("finds none outside the last paragraph, and calls an off-form line unclear", () => {
    expect(nextLineOf("Next: test #12\n\nDone: shipped.")).toBeNull();
    expect(nextLineOf("Done.\n\nNext steps: write the docs.")).toBeNull();
    expect(nextLineOf("Done.\n\nNext: more of the same.")?.kind).toBe("unclear");
  });
});

describe("the end-of-turn prompt check", () => {
  it("sends a reply with no Next line back, spelling out the three forms", () => {
    const reason = decide("Done: the table is live.")?.reason ?? "";
    expect(reason).toContain("doesn't end by telling Rigo what's next");
    expect(reason).toContain("test #<n>");
    expect(reason).toContain("you'll hear when");
    expect(reason).toContain("How would you like me to proceed?");
  });

  it("lets each of the three forms through", () => {
    expect(decide(REVIEW)).toBeNull();
    expect(decide(WORKING, { nextLine: on(true) })).toBeNull();
    expect(decide(DONE)).toBeNull();
  });

  it("sends back a line that is none of the three", () => {
    expect(decide("Done.\n\nNext: more of the same.")?.reason).toContain("isn't one of the three");
  });

  it("sends back work under way that nothing running backs, unless a scheduled task is named", () => {
    expect(decide(WORKING)?.reason).toContain("no helper or release is running");
    expect(
      nextLineProblem({
        reply: "Next: #14 Bid grid: the scheduled task reruns it at 7:30",
        backed: false,
      }),
    ).toBeNull();
    expect(nextLineProblem({ reply: WORKING, backed: null })).toBeNull();
  });

  it("sends it back once: never on the check's own continuation", () => {
    expect(decide("Done.", { input: { stop_hook_active: true } })).toBeNull();
  });

  it("stays quiet with the flag off, for helpers and for an empty reply", () => {
    expect(decide("Done.", { nextLine: null })).toBeNull();
    expect(decide("Done.", { parent: "thread-parent" })).toBeNull();
    expect(decide("")).toBeNull();
  });
});

describe("the prompt is not an unfiled question", () => {
  it("drops the Next line from what the question check reads, only with the flag on", () => {
    expect(replyForAsks(DONE, { on: true })).toBe("All merged.");
    expect(replyForAsks(DONE, null)).toBe(DONE);
    expect(decide(`${DONE} Start #21 Export? (rec: yes)`)).toBeNull();
    expect(
      decide(`Should the export include alternates?\n\n${REVIEW.split("\n\n")[1]}`)?.reason,
    ).toContain("nothing reached him");
  });
});

describe("one closing line: the Next line names the milestone", () => {
  it("reads form (b) with its milestone as work under way", () => {
    expect(
      nextLineOf(
        "Built the checks.\n\nNext: #229 Context on asks (M2): folding the closing line, you'll hear when it merges.",
      )?.kind,
    ).toBe("working");
  });

  it("spells out the milestone in form (b) when it sends a reply back", () => {
    const reason = decide("Done: the table is live.")?.reason ?? "";
    expect(reason).toContain("Next: #<n> <title> (<milestone>)");
    expect(reason).not.toMatch(/Doing/);
  });
});
