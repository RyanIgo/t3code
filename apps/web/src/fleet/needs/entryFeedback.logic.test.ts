import { describe, expect, it } from "vite-plus/test";

import { feedbackBody, historyLine, kindsFor } from "./entryFeedback.logic";

describe("Feedback on an entry", () => {
  it("builds the hub write for each kind, and says what is missing", () => {
    const base = { entryId: "dev:q-q1", text: " Too late ", option: null };
    expect(feedbackBody({ ...base, kind: null })).toEqual({
      missing: "Pick what kind of feedback.",
    });
    expect(feedbackBody({ ...base, kind: "respond" })).toEqual({
      body: { op: "entry-feedback", entry: "dev:q-q1", kind: "respond", text: "Too late" },
    });
    expect(feedbackBody({ ...base, kind: "fix" })).toEqual({
      missing: "Pick the choice that's wrong.",
    });
    expect(feedbackBody({ ...base, kind: "fix", option: "Keep it" })).toEqual({
      body: {
        op: "entry-feedback",
        entry: "dev:q-q1",
        kind: "fix",
        text: "Too late",
        option: "Keep it",
      },
    });
    expect(feedbackBody({ ...base, kind: "better", text: "  " })).toEqual({
      missing: "Write your note.",
    });
    expect(feedbackBody({ ...base, entryId: undefined, kind: "better" })).toEqual({
      missing: "This entry can't take feedback yet.",
    });
  });

  it("offers Fix this option only where the agent can rewrite it", () => {
    expect(kindsFor({}).map((k) => k.kind)).toEqual(["respond", "better", "fix"]);
    expect(kindsFor({ chatAsk: "a1" }).map((k) => k.kind)).toEqual(["respond", "better"]);
  });

  it("reads a history event in words", () => {
    expect(
      historyLine({ at: "", what: "feedback", kind: "fix", option: "Keep it", text: "Too late" }),
    ).toBe('Feedback (fix this option: "Keep it"): Too late');
    expect(historyLine({ at: "", what: "raised", text: "Ship it?" })).toBe("Asked: Ship it?");
  });
});
