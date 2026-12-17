import { describe, expect, it } from "vite-plus/test";

import {
  splitBackup,
  asksToRemind,
  backupQuestions,
  decidedLines,
  isHelperChat,
  itemRefs,
  lastReplyText,
  questionsInReply,
  stalePending,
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

describe("no noise from the end-of-turn check (#177)", () => {
  const cardsReply = [
    "Done: preview refreshed on the dev branch.",
    "",
    "Needs you:",
    "1. Try the three test cards on the preview (date filter, export, times).",
  ].join("\n");

  it("lets a line that only points at the chat's waiting test cards pass", () => {
    const base = { asks: [], startedAt: null, reply: cardsReply, waiting: [176, 177] };
    expect(unfiledQuestions({ ...base, cards: [176, 177] })).toEqual([]);
    // Without the fix (an older hub, or no card waiting) it is still flagged.
    expect(unfiledQuestions({ ...base, cards: [] })).toHaveLength(1);
    expect(unfiledQuestions({ ...base, cards: null })).toHaveLength(1);
  });

  it("still flags a card line that also asks something else of Rigo", () => {
    const reply = "Needs you:\n1. Try the test cards, then pick a name for the tab?";
    expect(
      unfiledQuestions({ asks: [], startedAt: null, reply, waiting: [], cards: [176] }),
    ).toHaveLength(1);
    const ui = "Needs you:\n1. Should the bids page use cards or a grid?";
    expect(
      unfiledQuestions({ asks: [], startedAt: null, reply: ui, waiting: [], cards: [176] }),
    ).toHaveLength(1);
  });

  const asked = (line) =>
    unfiledQuestions({
      asks: [],
      startedAt: null,
      reply: `Needs you:\n1. ${line}`,
      waiting: [],
      cards: [177],
    });

  // Auditor's disputes: every one must reach Rigo, whatever the wording.
  it.each([
    "Please try the test card. Can I turn on the production flag?",
    "Please try the test card, then confirm the launch date?",
    "Please try the test card and tell me whether to deploy?",
    "Try the test cards and approve the batch if they pass.",
    "Check the test card, then should I merge it?",
    "Test cards are up; ok to ship once they pass?",
    "Try the test card and let me know which layout you prefer.",
    "Try the test cards (and say if the flag can go on).",
    "Test cards waiting on you: #176 card times, can I ship #175?",
    "Try the test cards, launch Monday?",
  ])("flags a card line that also asks something: %s", (line) => {
    expect(asked(line)).toEqual([line]);
  });

  // Auditor, third round: a waiting item's number covers only its own pointer clause, and
  // a card pointer may name only cards that are waiting.
  const askedWith = (line) =>
    unfiledQuestions({
      asks: [],
      startedAt: null,
      reply: `Needs you:\n1. ${line}`,
      waiting: [177],
      cards: [177],
    });
  it.each([
    "Please try the test card for #177. Can I turn on the production flag?",
    "Could you try the test card: #999?",
    "#177: can I turn on the production flag?",
    "Test #177 on your computer, then can I ship it?",
    "Test cards waiting on you: #177 card times, #999 new tab.",
    // Round 5: a question mark is never a pointer.
    "Could you try the test card: #177?",
  ])("flags it though it names a waiting item: %s", (line) => {
    expect(askedWith(line)).toEqual([line]);
  });
  it.each([
    "Please try the test card for #177.",
    "Test #177 on your computer: open the chat list.",
  ])("stays quiet when it only points at waiting #177: %s", (line) => {
    expect(askedWith(line)).toEqual([]);
  });

  // Lines that only point at waiting cards stay quiet (every number named has a card waiting).
  const pointed = (line) =>
    unfiledQuestions({
      asks: [],
      startedAt: null,
      reply: `Needs you:\n1. ${line}`,
      waiting: [],
      cards: [140, 155, 159, 164, 174, 175, 176, 177],
    });
  it.each([
    "Test cards waiting, all on the preview: #176 card times, #175 live updates, #174 database-down banner, and #164, #159, #155 and #140.",
    "Try the three test cards on the preview (date filter, export, times).",
    "Test cards are waiting for you on the preview.",
    "Please try the test cards on your phone.",
    "Please try the test cards.",
    "Test cards waiting on you: #176 card times, #175 live updates.",
  ])("stays quiet on a pure pointer: %s", (line) => {
    expect(pointed(line)).toEqual([]);
  });

  it("reads items written out by name", () => {
    expect(itemRefs("Test Work Item 54 and item #55 on the preview")).toEqual([54, 55]);
    const reply = "Needs you:\n1. Test Work Item 54 on the preview.";
    expect(unfiledQuestions({ asks: [], startedAt: null, reply, waiting: [54] })).toEqual([]);
  });

  it("never asks a helper to file its report's questions (they go to its dev thread)", () => {
    const reply = "Needs you:\n1. Should the flag stay off on live?";
    const helper = "thread:delegated-task:command%3Amcp%3Aabc";
    expect(isHelperChat(helper)).toBe(true);
    expect(isHelperChat("thread-1", "dev-thread")).toBe(true);
    expect(isHelperChat("thread-1")).toBe(false);
    expect(stopHookDecision({ input: {}, threadId: helper, asks: [], reply })).toBeNull();
    expect(
      stopHookDecision({ input: {}, threadId: "t1", asks: [], reply, parent: "dev" }),
    ).toBeNull();
    expect(stopHookDecision({ input: {}, threadId: "t1", asks: [], reply })).not.toBeNull();
  });

  it("drops a backup left over from an earlier turn", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    expect(stalePending({ at: "2026-12-14T14:58:58Z" }, now)).toBe(true);
    expect(stalePending({ at: "2026-12-15T11:59:00Z" }, now)).toBe(false);
    expect(stalePending({}, now)).toBe(true);
  });
});

describe("pointer kinds: cards against cards, items against waiting (#177, auditor round 4)", () => {
  const ask = (line, { cards, waiting }) =>
    unfiledQuestions({
      asks: [],
      startedAt: null,
      reply: `Needs you:\n1. ${line}`,
      waiting,
      cards,
    });

  it.each([
    ["Could you try the test card for #177?", { cards: [178], waiting: [177] }],
    ["Could you try the test card for #177?", { cards: [], waiting: [177] }],
    ["Could you try test card 999?", { cards: [177], waiting: [177] }],
    ["Please check Work Item 999 on the preview.", { cards: [177], waiting: [177] }],
    ["Test cards waiting on you: #177 card times, #178 new tab.", { cards: [177], waiting: [178] }],
  ])("flags %s with %o", (line, sets) => {
    expect(ask(line, sets)).toEqual([line]);
  });

  // Every template × where its number is × what follows it. Quiet only when a card template names
  // a card waiting on Rigo, or an item template names a waiting item, and nothing follows.
  const CARD = 10; // has a test card waiting (and, as on the hub, waits on Rigo)
  const WAITING = 20; // waits on Rigo (a block or question), no card
  const NEITHER = 30;
  const sets = { cards: [CARD], waiting: [CARD, WAITING] };
  const templates = [
    { kind: "card", text: (n) => `Please try the test card for #${n}` },
    { kind: "card", text: (n) => `Could you try test card ${n}` },
    { kind: "card", text: (n) => `Test cards waiting on you: #${n} card times` },
    { kind: "card", text: (n) => `Try card #${n} on the preview` },
    { kind: "item", text: (n) => `Test #${n} on your computer` },
    { kind: "item", text: (n) => `Please check Work Item ${n} on the preview` },
    { kind: "item", text: (n) => `Still open from earlier: #${n}` },
  ];
  const numbers = [
    { n: CARD, card: true, waiting: true },
    { n: WAITING, card: false, waiting: true },
    { n: NEITHER, card: false, waiting: false },
  ];
  const seconds = [
    { what: "none", text: (line) => `${line}.`, quiet: true },
    { what: "none, no full stop", text: (line) => line, quiet: true },
    // Round 5: any "?" is filed, whatever the pointer before it.
    { what: "none, as a question", text: (line) => `${line}?`, quiet: false },
    {
      what: "a question after a colon",
      text: (line) => `${line}: Are the backups current?`,
      quiet: false,
    },
    { what: "a question in brackets", text: (line) => `${line} (backups current?)`, quiet: false },
    {
      what: "a question",
      text: (line) => `${line}. Can I turn on the production flag?`,
      quiet: false,
    },
    {
      what: "a question after then",
      text: (line) => `${line}, then confirm the launch date?`,
      quiet: false,
    },
    { what: "an instruction", text: (line) => `${line}, then approve the release.`, quiet: false },
    {
      what: "an instruction after and",
      text: (line) => `${line} and merge it into main.`,
      quiet: false,
    },
  ];
  const cases = templates.flatMap((template) =>
    numbers.flatMap((number) =>
      seconds.map((second) => {
        const pointsRight = template.kind === "card" ? number.card : number.waiting;
        return {
          line: second.text(template.text(number.n)),
          quiet: pointsRight && second.quiet,
        };
      }),
    ),
  );

  it("covers every combination", () => {
    expect(cases).toHaveLength(templates.length * numbers.length * seconds.length);
    expect(cases.filter((c) => c.quiet)).toHaveLength(
      2 * (4 * 1 + 3 * 2), // two "?"-free endings x (card templates: CARD; items: CARD, WAITING)
    );
  });

  it.each(cases)("$line → quiet: $quiet", ({ line, quiet }) => {
    expect(ask(line, sets)).toEqual(quiet ? [] : [line]);
  });
});

describe("a question mark is never a pointer (#177, auditor round 5)", () => {
  it.each([
    ["Please check #177: Are the backups current?", { waiting: [177], cards: [] }],
    ["Please try test card #177: Are the backups current?", { waiting: [], cards: [177] }],
    ["Test cards waiting, all on the preview: #177 card times?", { waiting: [], cards: [177] }],
  ])("flags %s with %o", (line, { waiting, cards }) => {
    const reply = `Needs you:\n1. ${line}`;
    expect(unfiledQuestions({ asks: [], startedAt: null, reply, waiting, cards })).toEqual([line]);
  });
});

describe("code review cleanups (#177)", () => {
  it('reads "Work Item 3" as an item, not a bare "item 3" in prose', () => {
    expect(itemRefs("item 3 of the plan needs a call")).toEqual([]);
    expect(itemRefs("Work Item 3 needs a call")).toEqual([3]);
    // So a general question goes on the chat's Agent asks, not beside Work Item #3.
    expect(splitBackup(["Is item 3 of the plan still needed?"])).toEqual({
      general: ["Is item 3 of the plan still needed?"],
      chat: [],
    });
  });

  it("checks the whole line, not the 140-character display cut", () => {
    const line =
      "Test cards waiting on you: #176 card times, #175 live updates, #174 database banner, #164 sidebar, #159 export, #155 chat names, #140 dates and times?";
    expect(line.length).toBeGreaterThan(140);
    const found = unfiledQuestions({
      asks: [],
      startedAt: null,
      reply: `Needs you:\n1. ${line}`,
      waiting: [],
      cards: [140, 155, 159, 164, 174, 175, 176],
    });
    expect(found).toEqual([line]);
    // The reminder shows it cut short.
    const decision = stopHookDecision({
      input: {},
      threadId: "t1",
      asks: [],
      reply: `Needs you:\n1. ${line}`,
      cards: [140],
    });
    expect(decision.reason).toContain("…");
  });
});

describe("each reply line against what is already filed (#191)", () => {
  const T0 = "2026-12-17T10:00:00.000Z";
  const NOW = "2026-12-17T10:05:00.000Z";
  const OLD = "2026-12-17T09:00:00.000Z";
  const entry = (kind, text, item = null, at = OLD, more = {}) => ({
    kind,
    text,
    item,
    at,
    ...more,
  });
  const check = (lines, filed, more = {}) =>
    unfiledQuestions({
      asks: filed.map((f) => ({ kind: f.kind, at: f.at })),
      startedAt: T0,
      reply: `Done.\n\nNeeds you:\n${lines.map((line, i) => `${i + 1}. ${line}`).join("\n")}`,
      waiting: [],
      cards: [],
      filed,
      ...more,
    });
  const color = entry("question", "Which color for the save button on checkout?", 12, NOW);

  it("one filed question no longer covers the others", () => {
    const other = "Should closed RFIs show by default?";
    expect(check(["Save button color on checkout: blue or red?", other], [color])).toEqual([other]);
    // An older hub sends no list: as before.
    expect(check([other], [color], { filed: null })).toEqual([]);
  });

  it("stays quiet about what is on his list already, in other words or by number", () => {
    const old = entry("question", "Show closed RFIs by default on the Union County page?", 14);
    const allow = entry("approval", "Drop the old color column?", 15);
    expect(check(["Should the Union County page show closed RFIs by default?"], [old])).toEqual([]);
    expect(check(["Approve #15."], [old, allow])).toEqual([]);
    expect(check(["Answer the question on #14 and #15."], [old, allow])).toEqual([]);
    const page = entry("review", "Mark the new header", 16, OLD, { url: "https://hub/a/header" });
    expect(check(["Mark the header mockup: https://hub/a/header"], [page])).toEqual([]);
  });

  it("covers one line per entry filed this turn on the item it names", () => {
    const lines = ["#12: blue or red?", "#12: keep the old link?"];
    expect(check(lines, [color])).toEqual([lines[1]]);
  });

  it("still flags another ask beside a filed one, and a number he doesn't have", () => {
    const beside = "Which color for the save button on checkout? Can I ship it to everyone?";
    expect(check([beside], [color])).toEqual([beside]);
    const joined = "Which color for the save button on checkout, and can I ship it?";
    expect(check([joined], [color])).toEqual([joined]);
    expect(check(["Approve #99."], [color])).toEqual(["Approve #99."]);
    const card = entry("card", "Open the invoice page and press the export button", 12);
    const asks = "Should the export button on the invoice page open a menu?";
    expect(check([asks], [card])).toEqual([asks]);
  });

  it("sends only the unfiled ones as the backup", () => {
    const pending = { questions: ["Save button color on checkout?", "Keep the old link?"], at: T0 };
    expect(backupQuestions({ pending, asks: [], filed: [color] })).toEqual(["Keep the old link?"]);
  });

  it("reminds of a question filed this turn once he spoke after it", () => {
    const asks = [{ ...ask(NOW), key: "k" }];
    const due = (rigoSpokeAt) => asksToRemind({ asks, startedAt: T0, rigoSpokeAt }).length;
    expect(due("2026-12-17T10:01:00.000Z")).toBe(0);
    expect(due("2026-12-17T10:06:00.000Z")).toBe(1);
  });
});

describe("what `items decided` says it closed", () => {
  it("names the closed question, or the open ones with how to clear them", () => {
    const closed = { settles: { closed: { id: "q1", text: "Blue?" }, open: [] } };
    expect(decidedLines(closed, { item: "#1" })).toEqual(['Closed its question q1: "Blue?"']);
    const open = { settles: { closed: null, open: [{ id: "q1", text: "Blue?" }] } };
    expect(decidedLines(open, { item: "#1" }).at(-1)).toBe('- q1: "Blue?"');
    expect(decidedLines(open, { item: "#1", answers: "none" })).toEqual([]);
    // An older hub closes nothing: say so only when asked to.
    expect(decidedLines({}, { item: "#1" })).toEqual([]);
    expect(decidedLines({}, { item: "#1", answers: "q1" })).toHaveLength(1);
  });
});
