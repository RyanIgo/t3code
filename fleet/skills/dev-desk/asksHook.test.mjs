import { describe, expect, it } from "vite-plus/test";

import {
  asksToRemind,
  backupQuestions,
  itemRefs,
  lastReplyText,
  questionsInReply,
  stopHookDecision,
  turnStartedAt,
  unfiledQuestions,
} from "./asksHook.mjs";

const ask = (at, label = "approval on #1") => ({
  label,
  text: "OK to drop the old column?",
  at,
  clear: "node desk.mjs items unblock #1",
  rewrite: 'node desk.mjs items block #1 approval "<new line>"',
});

describe("the end-of-turn asks hook", () => {
  it("is silent outside a T3 chat, on its own continuation, and with nothing open", () => {
    expect(
      stopHookDecision({ input: {}, threadId: null, asks: [ask("2026-12-04T10:00:00Z")] }),
    ).toBeNull();
    expect(
      stopHookDecision({
        input: { stop_hook_active: true },
        threadId: "t1",
        asks: [ask("2026-12-04T10:00:00Z")],
      }),
    ).toBeNull();
    expect(stopHookDecision({ input: {}, threadId: "t1", asks: [] })).toBeNull();
  });

  it("asks the agent to clear or rewrite what's open, with each command", () => {
    const decision = stopHookDecision({
      input: {},
      threadId: "t1",
      asks: [ask("2026-12-04T10:00:00Z")],
      startedAt: "2026-12-04T11:00:00Z",
    });
    expect(decision.decision).toBe("block");
    expect(decision.reason).toContain("approval on #1");
    expect(decision.reason).toContain("items unblock #1");
    expect(decision.reason).toMatch(/Clear each one/);
  });

  it("skips asks raised during this turn", () => {
    expect(
      stopHookDecision({
        input: {},
        threadId: "t1",
        asks: [ask("2026-12-04T11:05:00Z")],
        startedAt: "2026-12-04T11:00:00Z",
      }),
    ).toBeNull();
  });

  it("finds the turn's start: the last prompt, not a tool result", () => {
    const transcript = [
      { type: "user", timestamp: "2026-12-04T10:00:00Z", message: { content: "first" } },
      { type: "assistant", timestamp: "2026-12-04T10:00:05Z", message: { content: [] } },
      {
        type: "user",
        timestamp: "2026-12-04T11:00:00Z",
        message: { content: [{ type: "text", text: "go on" }] },
      },
      {
        type: "user",
        timestamp: "2026-12-04T11:01:00Z",
        message: { content: [{ type: "tool_result", content: "ok" }] },
      },
      { type: "user", isMeta: true, timestamp: "2026-12-04T11:02:00Z", message: { content: "x" } },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n");
    expect(turnStartedAt(transcript)).toBe("2026-12-04T11:00:00Z");
    expect(turnStartedAt("")).toBeNull();
  });
});

describe("questions left only in the reply (#54)", () => {
  const entry = (type, timestamp, content) =>
    JSON.stringify({ type, timestamp, message: { content } });

  it("reads the turn's last reply text", () => {
    const transcript = [
      entry("user", "2026-12-09T10:00:00Z", "go"),
      entry("assistant", "2026-12-09T10:00:05Z", [{ type: "text", text: "Working on it." }]),
      entry("assistant", "2026-12-09T10:01:00Z", [{ type: "tool_use", name: "Bash" }]),
      entry("assistant", "2026-12-09T10:02:00Z", [
        { type: "text", text: "Done.\n\nNeeds you:\n1. Merge PR #12?" },
      ]),
    ].join("\n");
    expect(lastReplyText(transcript)).toBe("Done.\n\nNeeds you:\n1. Merge PR #12?");
  });

  it("finds a Needs you list, or questions in the last paragraph", () => {
    expect(
      questionsInReply(
        "Done: x.\n\nNeeds you:\n1. Merge PR #12\n2. Show closed RFIs by default? (rec: no)\n\nThanks",
      ),
    ).toEqual(["Merge PR #12", "Show closed RFIs by default? (rec: no)"]);
    expect(questionsInReply("**Needs you:** 1. Pick a colour 2. Approve the deploy")).toEqual([
      "Pick a colour",
      "Approve the deploy",
    ]);
    expect(questionsInReply("Built it.\n\nShould I also remove the old button?")).toEqual([
      "Should I also remove the old button?",
    ]);
    expect(questionsInReply("Built it. Tests pass.")).toEqual([]);
  });

  it("sends the agent back once to file what it asked, unless it filed something this turn", () => {
    const reply = "Done.\n\nNeeds you:\n1. Approve the migration";
    const decision = stopHookDecision({
      input: {},
      threadId: "t1",
      asks: [],
      startedAt: "2026-12-09T10:00:00Z",
      reply,
    });
    expect(decision.decision).toBe("block");
    expect(decision.reason).toContain("Approve the migration");
    expect(decision.reason).toContain("items block");
    expect(
      stopHookDecision({
        input: {},
        threadId: "t1",
        asks: [ask("2026-12-09T10:01:00Z")],
        startedAt: "2026-12-09T10:00:00Z",
        reply,
      }),
    ).toBeNull();
    expect(
      stopHookDecision({ input: { stop_hook_active: true }, threadId: "t1", asks: [], reply }),
    ).toBeNull();
  });

  it("leaves alone what already waits on Rigo: test cards, approvals, headings", () => {
    const reply = [
      "Done.",
      "",
      "Needs you:",
      "1. Test #54 on your computer: ask an agent a question.",
      "2. Still open from earlier:",
      "   - #34: test the right-click menu.",
      "3. Merge [PR claude-setup #112 Retire test sheets](https://github.com/x/y/pull/112).",
    ].join("\n");
    expect(itemRefs("Merge [PR claude-setup #112 Retire](https://x/pull/112) for #53")).toEqual([
      53,
    ]);
    expect(
      unfiledQuestions({ asks: [], startedAt: "2026-12-09T10:00:00Z", reply, waiting: [54, 34] }),
    ).toEqual([
      "Merge [PR claude-setup #112 Retire test sheets](https://github.com/x/y/pull/112).",
    ]);
  });

  it("only sends a backup to Rigo when the agent filed nothing and didn't say none were needed", () => {
    const pending = { questions: ["Approve the migration"], at: "2026-12-09T10:05:00Z" };
    expect(backupQuestions({ pending, asks: [] })).toEqual(["Approve the migration"]);
    expect(backupQuestions({ pending, asks: [ask("2026-12-09T10:06:00Z")] })).toEqual([]);
    expect(backupQuestions({ pending: null, asks: [] })).toEqual([]);
  });

  it("reminds the agent to clear its own asks once answered, chat copies included", () => {
    const decision = stopHookDecision({
      input: {},
      threadId: "t1",
      asks: [{ ...ask("2026-12-09T09:00:00Z"), kind: "chat" }],
      startedAt: "2026-12-09T10:00:00Z",
      reply: "Done.",
    });
    expect(decision.reason).toContain("Clear each one he answered");
  });
});

describe("one reminder per ask per Rigo message (#76)", () => {
  const open = { ...ask("2026-12-04T10:00:00Z"), key: "block:i1:x" };
  const turn = (extra) =>
    stopHookDecision({ input: {}, threadId: "t1", startedAt: "2026-12-04T11:00:00Z", ...extra });

  it("reminds of an ask never reminded", () => {
    expect(turn({ asks: [open] })?.decision).toBe("block");
  });

  it("stays quiet on later turns when Rigo hasn't written since the reminder", () => {
    const reminded = { ...open, remindedAt: "2026-12-04T11:05:00Z" };
    expect(turn({ asks: [reminded], rigoSpokeAt: "2026-12-04T10:30:00Z" })).toBeNull();
    expect(turn({ asks: [reminded], rigoSpokeAt: null })).toBeNull();
    // Five wakes in a row, nothing from Rigo: still quiet.
    for (let i = 0; i < 5; i += 1)
      expect(turn({ asks: [reminded], startedAt: `2026-12-04T12:0${i}:00Z` })).toBeNull();
  });

  it("reminds once more after Rigo writes again", () => {
    const reminded = { ...open, remindedAt: "2026-12-04T11:05:00Z" };
    expect(turn({ asks: [reminded], rigoSpokeAt: "2026-12-04T11:10:00Z" })?.decision).toBe("block");
    expect(
      asksToRemind({
        asks: [reminded],
        startedAt: "2026-12-04T11:00:00Z",
        rigoSpokeAt: "2026-12-04T11:10:00Z",
      }).map((a) => a.key),
    ).toEqual(["block:i1:x"]);
  });
});

describe("#98 gap 8: asks the hub already lists for Rigo", () => {
  const reply = "Done.\n\nNeeds you:\n1. Approve release batch #6 (#95 + #96) on the hub?";
  it("skips a line about a batch already waiting for his Approve", () => {
    expect(
      unfiledQuestions({ asks: [], startedAt: null, reply, waiting: [], batches: [6] }),
    ).toEqual([]);
  });
  it("still flags a batch he doesn't have, and other questions", () => {
    expect(
      unfiledQuestions({ asks: [], startedAt: null, reply, waiting: [], batches: [5] }),
    ).toHaveLength(1);
    const mixed = "Needs you:\n1. Approve batch #6?\n2. Show closed RFIs by default?";
    expect(
      unfiledQuestions({ asks: [], startedAt: null, reply: mixed, waiting: [], batches: [6] }),
    ).toEqual(["Show closed RFIs by default?"]);
  });
  it("reads a batch number as no Work Item", () => {
    expect(itemRefs("approve batch #6 for #95")).toEqual([6, 95]);
  });
  it("from an older hub (no batches), flags it as before", () => {
    expect(unfiledQuestions({ asks: [], startedAt: null, reply, waiting: [] })).toHaveLength(1);
  });
});

describe("#98 auditor dispute: a separate question beside a batch approval", () => {
  const args = (reply) => ({ asks: [], startedAt: null, reply, waiting: [], batches: [6] });
  it("flags the whole line when another question shares it", () => {
    expect(
      unfiledQuestions(
        args("Needs you:\n1. Approve batch #6? Should closed RFIs show by default?"),
      ),
    ).toEqual(["Approve batch #6? Should closed RFIs show by default?"]);
    expect(
      unfiledQuestions(
        args("Needs you:\n1. Approve batch #6 on the hub, and should we keep the old link?"),
      ),
    ).toEqual(["Approve batch #6 on the hub, and should we keep the old link?"]);
    // Not split on a dash: when unsure, the whole line stays flagged.
    expect(
      unfiledQuestions(args("Needs you:\n1. Approve batch #6 — then pick a name for the new tab")),
    ).toEqual(["Approve batch #6 — then pick a name for the new tab"]);
  });
  it("still drops a line that is only the approval", () => {
    expect(
      unfiledQuestions(args("Needs you:\n1. Approve release batch #6 (#95 + #96) on the hub.")),
    ).toEqual([]);
  });
});

describe("#98 auditor dispute round 2: only a pure approval of a listed batch is skipped", () => {
  const args = (reply) => ({ asks: [], startedAt: null, reply, waiting: [], batches: [6] });
  it("flags an approval joined to another ask by 'and'", () => {
    const line = "Approve batch #6 and decide whether to keep the old entry?";
    expect(unfiledQuestions(args(`Needs you:\n1. ${line}`))).toEqual([line]);
  });
  it("flags any other question about a listed batch", () => {
    const line = "Should we hold batch #6 until finance signs off?";
    expect(unfiledQuestions(args(`Needs you:\n1. ${line}`))).toEqual([line]);
  });
  it("skips the plain approval", () => {
    expect(unfiledQuestions(args("Needs you:\n1. Approve batch #6 on the Deploys view."))).toEqual(
      [],
    );
  });
  it("skips an approval naming only its items in parentheses", () => {
    expect(unfiledQuestions(args("Needs you:\n1. Approve batch #6 (#95, #96)."))).toEqual([]);
  });
  it("flags a question inside parentheses (auditor, #98 round 3)", () => {
    expect(
      unfiledQuestions(args("Needs you:\n1. Approve batch #6 (do we also need finance sign-off?)")),
    ).toEqual(["Approve batch #6 (do we also need finance sign-off?)"]);
  });
  it("flags another ask beside an approval whose listed items are waiting (auditor, #98 round 4)", () => {
    const waiting = { waiting: [95, 96] };
    for (const line of [
      "Approve batch #6 (#95, #96); do we need an extra check?",
      "Approve batch #6 (#95, #96) - do we need an extra check?",
      "Approve batch #6 (#95, #96) and do we need an extra check?",
    ])
      expect(unfiledQuestions({ ...args(`Needs you:\n1. ${line}`), ...waiting })).not.toEqual([]);
    expect(
      unfiledQuestions({ ...args("Needs you:\n1. Approve batch #6 (#95, #96)."), ...waiting }),
    ).toEqual([]);
  });
  it("flags an approval of a batch he doesn't have", () => {
    expect(unfiledQuestions({ ...args("Needs you:\n1. Approve batch #7."), batches: [6] })).toEqual(
      ["Approve batch #7."],
    );
  });
});

describe("#98 auditor dispute round 5: markdown or bare item lists never hide a question", () => {
  const args = (reply) => ({ asks: [], startedAt: null, reply, waiting: [95, 96], batches: [6] });
  it("flags a separate ask beside a bolded batch or items listed without parentheses", () => {
    for (const line of [
      "Approve **batch #6**; do we need an extra check?",
      "Approve **batch #6 (#95, #96)** - should #95 also get a card?",
      "Approve batch #6: #95, #96; do we need an extra check?",
      "Approve batch #6 #95 #96 and should I start #97?",
      "Approve `batch #6`, and also pick a name?",
      "Approve **batch #6** (#95, #96); do we need an extra check?",
      "Approve batch #6 for #95 and #96; do we need an extra check?",
    ])
      expect(unfiledQuestions(args(`Needs you:\n1. ${line}`))).toEqual([line]);
  });
  it("still skips a plain or bolded approval of a listed batch", () => {
    for (const line of [
      "Approve batch #6.",
      "**Approve batch #6** on the hub.",
      "Approve _batch #6_ (#95, #96).",
    ])
      expect(unfiledQuestions(args(`Needs you:\n1. ${line}`))).toEqual([]);
  });
});
