// On 2026-12-14 `items show` printed question ids as 8 characters, and two questions asked
// together shared those 8, so `items unask` with the printed id was refused with no way forward.
import { describe, expect, it } from "vite-plus/test";

import { shortQuestionId } from "./questionIds.mjs";
import { itemAsks } from "./staleAsks.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";
import { agentAsksLines, shortQuestionId as deskShortId } from "../skills/dev-desk/asksHook.mjs";

const at = "2026-12-14T15:00:00.000Z";
const DEV = "dev-thread-0001";
const ctx = (flags, id = "w2") => ({ at, by: "agent", id, actor: DEV, owner: DEV, ...flags });
const flagOn = { hubFlags: { questionIds: true } };

// Two questions filed in one go: ids abcdef123456-0 and abcdef123456-1.
const twoAsked = () => {
  const asked = changeItems(
    emptyItems(),
    {
      op: "ask-general",
      type: "question",
      questions: ["Push to production?", "Turn the flag on for everyone?"],
      fromChat: true,
    },
    ctx({}, "abcdef123456"),
  );
  if (asked.error) throw new Error(asked.error);
  return asked.state;
};

describe("question ids: the printed id works, an ambiguous one lists its matches (flag 875bb08accf5)", () => {
  it("the two questions share their first 8 characters (the 14 Dec case)", () => {
    const ids = twoAsked().generalAsks.comments.map((c) => c.id);
    expect(ids).toEqual(["abcdef123456-0", "abcdef123456-1"]);
  });

  it("flag off: the 8-character id is refused without saying which questions match (the bug)", () => {
    const result = changeItems(
      twoAsked(),
      { op: "withdraw-question", item: "asks", question: "abcdef12" },
      ctx({}),
    );
    expect(result.error).toBe("More than one question starts with abcdef12.");
  });

  it("flag on: an ambiguous prefix names each match for unask, answer and escalate", () => {
    for (const op of ["withdraw-question", "answer", "escalate"]) {
      const result = changeItems(
        twoAsked(),
        { op, item: "asks", question: "abcdef12", answer: "yes" },
        ctx(flagOn),
      );
      expect(result.error).toContain('abcdef123456-0 ("Push to production?")');
      expect(result.error).toContain('abcdef123456-1 ("Turn the flag on for everyone?")');
    }
  });

  it("flag on: ids print long enough to be unique, and that id withdraws exactly one question", () => {
    const state = twoAsked();
    const [first, second] = state.generalAsks.comments;
    const short = shortQuestionId(state.generalAsks, first.id, { unique: true });
    expect(short).toBe("abcdef123456-0");
    expect(deskShortId(state.generalAsks, second.id, { unique: true })).toBe("abcdef123456-1");
    const done = changeItems(
      state,
      { op: "withdraw-question", item: "asks", question: short },
      ctx(flagOn),
    );
    expect(done.error).toBeUndefined();
    expect(done.comment.id).toBe(first.id);
  });

  it("a question with no near twin keeps its 8 characters", () => {
    const item = {
      comments: [
        { kind: "question", id: "0123456789ab" },
        { kind: "question", id: "ffff00001111" },
      ],
    };
    expect(shortQuestionId(item, "0123456789ab", { unique: true })).toBe("01234567");
    expect(shortQuestionId(item, "0123456789ab")).toBe("01234567");
  });

  it("flag on: the hub's clear commands and items show print the unique id", () => {
    const state = twoAsked();
    const clears = itemAsks(state, { uniqueIds: true }).map((ask) => ask.clear);
    expect(clears.some((line) => line.endsWith("unask asks abcdef123456-0"))).toBe(true);
    expect(itemAsks(state).map((ask) => ask.clear)[0]).toMatch(/unask asks abcdef12$/);
    const lines = agentAsksLines(state.generalAsks, { uniqueIds: true }).join("\n");
    expect(lines).toContain("abcdef123456-0: Push to production?");
    expect(lines).toContain("abcdef123456-1: Turn the flag on for everyone?");
  });
});
