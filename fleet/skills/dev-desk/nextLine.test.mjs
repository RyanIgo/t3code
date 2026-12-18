import { describe, expect, it } from "vite-plus/test";

import { nextLineOf, nextLineProblem, replyForAsks, stopHookDecision } from "./asksHook.mjs";

const THREAD = "thread-dev";
const on = (backed = false) => ({ on: true, backed });
const decide = (reply, extra = {}) =>
  stopHookDecision({ input: {}, threadId: THREAD, asks: [], reply, nextLine: on(), ...extra });

describe("the reply's Next line (#200)", () => {
  it("reads each of the three forms from the last paragraph", () => {
    expect(nextLineOf("Done: shipped.\n\nNext (you): 1. Test #12\n2. Approve batch #6")).toEqual({
      kind: "you",
      text: "1. Test #12 2. Approve batch #6",
    });
    expect(nextLineOf("Done.\n\n**Next (me):** helper builds #14 — you'll hear by 3 pm")).toEqual({
      kind: "me",
      text: "helper builds #14 — you'll hear by 3 pm",
    });
    expect(
      nextLineOf("Done.\n\nNext: nothing waiting on you. Start #21 Export? (rec: yes)"),
    ).toEqual({ kind: "idle", text: "nothing waiting on you. Start #21 Export? (rec: yes)" });
  });

  it("finds none when it isn't in the last paragraph, or is only 'Next steps'", () => {
    expect(nextLineOf("Next (you): 1. Test #12\n\nDone: shipped.")).toBeNull();
    expect(nextLineOf("Done.\n\nNext steps: write the docs.")).toBeNull();
    expect(nextLineOf("")).toBeNull();
  });
});

describe("the end-of-turn check's Next line (#200)", () => {
  it("sends a reply with no Next line back", () => {
    const decision = decide("Done: the table is live.");
    expect(decision?.decision).toBe("block");
    expect(decision?.reason).toContain("no Next line");
  });

  it("lets each form through", () => {
    expect(decide("Done.\n\nNext (you): 1. Test #12")).toBeNull();
    expect(decide("Done.\n\nNext: nothing waiting on you, nothing queued.")).toBeNull();
    expect(
      decide("Done.\n\nNext (me): helper on #14 — you'll hear today", { nextLine: on(true) }),
    ).toBeNull();
  });

  it("sends back a Next (me) that nothing running backs", () => {
    const decision = decide("Done.\n\nNext (me): I'll check the deploy — you'll hear tonight");
    expect(decision?.reason).toContain("no helper or release is running");
    expect(
      nextLineProblem({ reply: "Next (me): rerun at 7:30, a scheduled task", backed: false }),
    ).toBeNull();
  });

  it("checks only the missing line when the hub can't say what runs", () => {
    expect(nextLineProblem({ reply: "Next (me): later", backed: null })).toBeNull();
    expect(nextLineProblem({ reply: "Done.", backed: null })).toBe("missing");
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

describe("the idle Next line's offer is not an unfiled question (#200)", () => {
  it("lets 'Start #21 …?' through with the flag on, and still checks Next (you)", () => {
    expect(
      decide("Done.\n\nNext: nothing waiting on you. Start #21 Export? (rec: yes)"),
    ).toBeNull();
    expect(replyForAsks("Done.\n\nNext: Start #21? (rec: yes)", { on: true })).toBe("Done.");
    expect(replyForAsks("Done.\n\nNext: Start #21?", null)).toContain("Start #21?");
    const you = "Done.\n\nNext (you): 1. Should the export include alternates?";
    expect(replyForAsks(you, { on: true })).toBe(you);
    expect(decide(you)?.reason).toContain("nothing reached him");
  });
});
