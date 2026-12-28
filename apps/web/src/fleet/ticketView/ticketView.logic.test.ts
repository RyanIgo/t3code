import { describe, expect, it } from "vite-plus/test";

import type { Need } from "../needs/needsData";
import { parseWorkItems, type WorkItem } from "../workItems/workItems";
import { type ChatWords, conversation, latestTalk, ticketLines } from "./ticketScreen.logic";
import {
  answerBody,
  answerText,
  draftState,
  FAIL,
  FEEDBACK_SHORTS,
  feedbackChange,
  lastAnswer,
  NO_DRAFT,
  PASS,
  SKIP,
  splitAsk,
  waitingAsks,
  waitingKicker,
} from "./waiting.logic";

const NOW = new Date("2026-12-16T15:00:00.000Z");
const item = (over: Record<string, unknown> = {}): WorkItem =>
  parseWorkItems({
    items: [
      {
        id: "i1",
        number: 1,
        type: "fix",
        title: "Flag unreadable files",
        status: "test",
        summary: { needsYou: true },
        comments: [],
        ...over,
      },
    ],
  })[0]!;
const test = {
  id: "t1",
  kind: "test",
  by: "agent",
  at: "2026-12-16T08:00:00.000Z",
  text: "Check the monitor lists both files.\n1. Open the monitor\n2. Read the verdict",
  pass: "Both are listed",
  preview: "http://localhost:8791/",
};
const question = {
  id: "q1",
  kind: "question",
  by: "agent",
  at: "2026-12-16T09:00:00.000Z",
  text: "What happens to the files?",
  options: ["Flag them", "Hold"],
  choices: [{ label: "Flag them", does: "Go-live goes ahead" }, { label: "Hold" }],
  rec: "Flag them",
};
const need = (over: Partial<Need>): Need =>
  ({
    id: "n1",
    threadId: "th",
    environmentId: null,
    chat: null,
    app: null,
    item: null,
    kind: "question",
    urgent: false,
    text: "Which one?",
    options: ["A", "B"],
    at: NOW.toISOString(),
    ...over,
  }) as Need;
const asksOf = (input: Partial<Parameters<typeof waitingAsks>[0]>) =>
  waitingAsks({ items: [], asks: null, needs: [], ticket: null, now: NOW, ...input });

describe("what is waiting on Rigo", () => {
  it("reads a test card as one ask with its steps, where it runs and its links", () => {
    const [ask] = asksOf({
      items: [
        item({
          comments: [
            {
              ...test,
              why: "Last check before go-live (https://github.com/cfevans/x/pull/121)",
              background: ["Dec 15: two files can't be read"],
              minutes: 3,
            },
          ],
        }),
      ],
    });
    expect(ask).toMatchObject({
      kind: "test",
      ask: "Check the monitor lists both files.",
      steps: ["Open the monitor", "Read the verdict"],
      background: ["Dec 15: two files can't be read"],
      links: [
        { label: "Preview (localhost:8791)", url: "http://localhost:8791/" },
        { label: "PR #121", url: "https://github.com/cfevans/x/pull/121" },
      ],
    });
    expect(waitingKicker(ask!)).toBe(
      "Waiting on you · your review · on your computer · about 3 min",
    );
    // Under the item screen's own Waiting on you heading, it says only what it is.
    expect(waitingKicker(ask!, true)).toBe("A review · on your computer · about 3 min");
    expect(waitingKicker({ ...ask!, kind: "question" }, true)).toMatch(/^A question · /);
  });

  it("falls back to what is on record for an older card, and never guesses the minutes", () => {
    const [ask] = asksOf({
      items: [
        item({
          comments: [test],
          progress: { stage: "merged", text: "Built it", at: "2026-12-16T08:00:00.000Z" },
        }),
      ],
      ticket: {
        state: "you",
        waitingFor: null,
        steps: [{ text: "Posted the card", at: "2026-12-16T09:00:00.000Z" }],
      },
    });
    expect(ask?.why).toContain("Fix #1, “Flag unreadable files”");
    expect(ask?.background).toEqual(["7 h ago: Built it", "6 h ago: Posted the card"]);
    expect(ask?.minutes).toBeNull();
  });

  it("marks the agent's pick, puts questions before tests and skipped ones last", () => {
    const items = [item({ comments: [test, question] })];
    expect(asksOf({ items }).map((ask) => ask.key)).toEqual(["q1", "t1"]);
    expect(asksOf({ items })[0]?.choices).toEqual([
      { label: "Flag them", does: "Go-live goes ahead", rec: true },
      { label: "Hold", does: null, rec: false },
    ]);
    const skipped = [item({ comments: [test, { ...question, skipped: { at: "x" } }] })];
    expect(asksOf({ items: skipped }).map((ask) => ask.key)).toEqual(["t1", "q1"]);
  });

  it("shows a raised need once, not again beside its own question card", () => {
    const items = [item({ comments: [question] })];
    const needs = [need({ id: "n1", question: "q1" }), need({ id: "n2", kind: "stuck" })];
    expect(asksOf({ items, needs }).map((ask) => ask.key)).toEqual(["n2", "q1"]);
  });

  it("says the ticket's own line only when nothing else is open", () => {
    const ticket = { state: "you", waitingFor: "Say who gets the report" };
    expect(asksOf({ ticket })[0]?.ask).toBe("Say who gets the report");
    expect(asksOf({ ticket, items: [item({ comments: [test] })] })).toHaveLength(1);
    expect(asksOf({ ticket: { state: "working", waitingFor: null } })).toEqual([]);
  });

  it("leaves finished and stashed items out", () => {
    expect(asksOf({ items: [item({ status: "done" }), item({ stashed: true })] })).toEqual([]);
  });

  it("answers an Agent asks question on that entry", () => {
    const asks = item({ id: "asks", general: true, comments: [question] });
    expect(answerBody(asksOf({ asks })[0]!, "Hold")).toEqual({
      op: "answer",
      item: "asks",
      question: "q1",
      answer: "Hold",
    });
  });

  it("splits a long first paragraph after its first sentence", () => {
    const split = splitAsk(`Pick what happens to the files. ${"More words here. ".repeat(12)}`);
    expect(split.ask).toBe("Pick what happens to the files.");
    expect(split.detail).toContain("More words here.");
  });
});

describe("the ticket in three lines", () => {
  const ticket = { state: "working", summary: null, messages: [], steps: [] };
  it("uses the agent's lines, else only what is on record", () => {
    const lines = { asked: "A", stands: "B", next: "C" };
    const summary = { issue: "I", resolution: null, procore: null };
    expect(ticketLines({ ...ticket, summary: { ...summary, ...lines } }, [])).toEqual(lines);
    expect(ticketLines({ ...ticket, summary, steps: [{ text: "Looked", at: "x" }] }, [])).toEqual({
      asked: "I",
      stands: "Looked",
      next: "Ask the agent: it hasn't written what's next.",
    });
    const asks = asksOf({ items: [item({ comments: [test] })] });
    expect(ticketLines(ticket, asks).next).toBe("Your test above.");
  });
});

describe("the conversation", () => {
  const word = (id: string, over: Partial<ChatWords>): ChatWords => ({
    id,
    role: "assistant",
    text: id,
    at: `2026-12-16T0${id.length}:00:00.000Z`,
    runId: "r1",
    own: false,
    ...over,
  });
  it("keeps the agent's last word per run and only Rigo's own messages", () => {
    const words = [
      word("a", { role: "user", own: true }),
      word("bb", {}),
      word("ccc", {}),
      word("dddd", { role: "user" }),
      word("eeeee", { runId: "r2" }),
      word("ffffff", { role: "user", own: true }),
    ];
    const all = conversation(words, []);
    expect(all.map((entry) => entry.id)).toEqual(["a", "ccc", "eeeee", "ffffff"]);
    expect(latestTalk(all).map((entry) => entry.id)).toEqual(["eeeee", "ffffff"]);
  });

  it("falls back to the items' notes and always has the decisions", () => {
    const decided = { id: "d1", kind: "decided", at: "2026-12-15T00:00:00Z", text: "Flag" };
    const note = { id: "n1", kind: "note", by: "agent", at: "2026-12-16T00:00:00Z", text: "Up" };
    const items = [item({ comments: [note, decided] })];
    expect(conversation(null, items).map((entry) => entry.who)).toEqual(["decided", "agent"]);
    expect(conversation([], items).map((entry) => entry.who)).toEqual(["decided"]);
  });
});

describe("a ticket whose question was answered", () => {
  const ask = "Close the go-live ticket now?";
  const ticket = {
    state: "you",
    waitingFor: ask,
    updatedAt: "2026-12-16T12:00:00.000Z",
  };
  const decided = {
    id: "d1",
    kind: "decided",
    by: "Rigo",
    at: "2026-12-15T16:00:00.000Z",
    text: `${ask} → Keep open`,
  };
  const waits = (comments: ReadonlyArray<Record<string, unknown>>, over = {}) =>
    waitingAsks({
      items: [item({ comments, status: "agent", summary: { needsYou: false } })],
      asks: null,
      needs: [],
      ticket: { ...ticket, ...over },
      now: NOW,
    });

  it("isn't waiting on him, even before the ticket's own state catches up", () => {
    expect(waits([decided])).toEqual([]);
    expect(lastAnswer([item({ comments: [decided] })])).toEqual({
      question: ask,
      answer: "Keep open",
      at: decided.at,
    });
  });

  it("counts a question the ticket named in other words, when it was open as the ticket moved", () => {
    const answered = {
      ...question,
      answer: { text: "Hold", by: "Rigo", at: "2026-12-16T13:00:00.000Z" },
    };
    expect(waits([answered], { waitingFor: "the files" })).toEqual([]);
  });

  it("still waits when only something else was decided", () => {
    const other = { ...decided, at: "2026-12-16T14:00:00.000Z", text: "Runs at 2am" };
    expect(waits([other])).toMatchObject([{ kind: "note", ask }]);
  });
});

describe("a drafted answer", () => {
  const [asked, tried] = [question, test].map(
    (card) => asksOf({ items: [item({ comments: [card] })] })[0]!,
  );
  const draft = (choice: string | null, text = "") => ({ ...NO_DRAFT, choice, text });

  it("keeps his pick first and whole, with his words after it", () => {
    expect(answerText(draft("Flag them", " Both of them "))).toBe("Flag them. Both of them");
    expect(answerText(draft("Ship?", "Yes"))).toBe("Ship? Yes");
    expect(answerText(draft(null, "Neither"))).toBe("Neither");
    expect(answerText(draft(SKIP, "Later this week"))).toBe(SKIP);
  });

  it("needs what he saw before a Fail goes, and a pick before a test's note does", () => {
    expect(draftState(asked!, undefined)).toBe("empty");
    expect(draftState(asked!, draft(null, "Neither"))).toBe("ready");
    expect(draftState(tried!, draft(PASS))).toBe("ready");
    expect(draftState(tried!, draft(FAIL))).toMatch(/what you saw/);
    expect(draftState(tried!, draft(FAIL, "One file"))).toBe("ready");
    expect(draftState(tried!, draft(null, "One file"))).toMatch(/Pass or Fail/);
  });
});

describe("feedbackChange", () => {
  const short = FEEDBACK_SHORTS[0]!;
  const [asked, tried] = [question, test].map(
    (card) => asksOf({ items: [item({ comments: [card] })] })[0]!,
  );

  it("goes on the question's own history, in words the agent can act on", () => {
    const change = feedbackChange(asked!, short, " Say which files. ");
    expect(change).toMatchObject({ op: "entry-feedback", entry: "q-q1", kind: "respond" });
    expect(change?.text).toBe(`${short.label}. ${short.means} Say which files.`);
  });

  it("is a feedback reply on the item for a test card", () => {
    const change = feedbackChange(tried!, null, "Too many steps");
    expect(change).toMatchObject({
      op: "comment",
      item: "i1",
      reply: "feedback",
      keepRaised: true,
    });
    expect(change?.text).toMatch(/^About ".+": Too many steps$/);
  });

  it("never turns feedback into the answer to something raised", () => {
    const [raised] = asksOf({ needs: [need({})] });
    expect(feedbackChange(raised!, short, "")).toBeNull();
  });
});
