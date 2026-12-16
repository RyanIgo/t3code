import { describe, expect, it } from "vite-plus/test";

import { waitingAsks } from "../ticketView/waiting.logic";
import { parseWorkItems, type WorkItem } from "../workItems/workItems";
import { itemLines, itemThread } from "./itemScreen.logic";

const NOW = new Date("2026-12-16T15:00:00.000Z");
const at = (hour: number) => `2026-12-16T${String(hour).padStart(2, "0")}:00:00.000Z`;
const item = (over: Record<string, unknown> = {}): WorkItem =>
  parseWorkItems({
    items: [
      {
        id: "i1",
        number: 1,
        type: "fix",
        title: "Flag unreadable files",
        status: "agent",
        summary: { move: "agent" },
        comments: [],
        ...over,
      },
    ],
  })[0]!;
const note = (id: string, hour: number, text: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "note",
  by: "agent",
  at: at(hour),
  text,
  ...over,
});
const question = { ...note("q1", 9, "What happens to the files?"), kind: "question" };
const linesOf = (it: WorkItem) =>
  itemLines(it, waitingAsks({ items: [it], asks: null, needs: [], ticket: null, now: NOW }));

describe("itemLines", () => {
  it("shows the lines the agent wrote", () => {
    const forYou = { asked: "Flag bad files", stands: "Built", next: "Ships tonight", at: at(9) };
    expect(linesOf(item({ forYou }))).toEqual({
      asked: "Flag bad files",
      stands: "Built",
      next: "Ships tonight",
      stale: false,
    });
    expect(linesOf(item({ forYou: { ...forYou, stale: true } })).stale).toBe(true);
  });

  it("starts with the request and the first sentence of the latest word, without ids, commits or who said it", () => {
    const wall = "More about it. ".repeat(60);
    const lines = linesOf(
      item({
        details: `Rigo 2026-12-15: The monitor should list every bad file. ${wall}`,
        comments: [note("n1", 8, `merged: The list is on the dev branch at 476a4d1e71. ${wall}`)],
      }),
    );
    expect(lines.asked).toMatch(/^The monitor should list every bad file\. More about it\./);
    expect(lines.asked.length).toBeLessThanOrEqual(401);
    expect(lines.stands).toBe("The list is on the dev branch.");
    expect(lines.next).toBe("Nothing for you: the agent is on it.");
  });

  it("takes a check-in newer than the agent's line, and points at what waits", () => {
    const lines = linesOf(
      item({
        status: "test",
        forYou: { stands: "Planned", at: at(8) },
        progress: { stage: "building", text: "Tests pass", at: at(10) },
        comments: [question],
      }),
    );
    expect(lines.stands).toBe("Tests pass");
    expect(lines.next).toBe("You: answer the question below.");
  });
});

describe("itemThread", () => {
  it("runs oldest to newest and folds routine notes side by side into one line", () => {
    const thread = itemThread(
      item({
        details: "List the bad files",
        comments: [
          note("n1", 8, "planned: first the list"),
          note("n2", 9, "building: the list, in thread:abc-123"),
          note("n3", 10, "Two files can't be read. Keep them?"),
          note("n4", 11, "merged: on the dev branch"),
          note("n5", 12, "Looks good", { by: "Rigo" }),
        ],
      }),
    );
    expect(thread.map((entry) => entry.kind)).toEqual([
      "said",
      "updates",
      "said",
      "updates",
      "said",
    ]);
    expect(thread[1]).toMatchObject({
      lines: [{ text: "first the list" }, { text: "the list, in" }],
    });
    expect(thread.at(-1)).toMatchObject({ who: "you", text: "Looks good" });
  });

  it("leaves out what still waits, which stands below the thread", () => {
    expect(itemThread(item({ status: "test", comments: [question] }))).toEqual([]);
  });

  it("shows an answer to something raised once, as the decision", () => {
    const thread = itemThread(
      item({
        comments: [
          note("n1", 9, "Re: Keep them?: Keep", { by: "Rigo" }),
          { ...note("d1", 9, "Keep them? → Keep", { by: "Rigo" }), kind: "decided" },
        ],
      }),
    );
    expect(thread).toMatchObject([{ kind: "decided", question: "Keep them?", text: "Keep" }]);
  });

  it("shows a test with its result, and only the latest can be changed", () => {
    const result = (id: string, hour: number, outcome: string) => ({
      ...note(id, hour, "", { by: "Rigo" }),
      kind: "result",
      testId: "t1",
      outcome,
    });
    const thread = itemThread(
      item({
        comments: [
          { ...note("t1", 8, "Open the monitor\n1. Look"), kind: "test" },
          result("r1", 9, "fail"),
          result("r2", 10, "pass"),
        ],
      }),
    );
    expect(thread.slice(1)).toMatchObject([
      { outcome: "fail", current: false, test: "Open the monitor" },
      { outcome: "pass", current: true },
    ]);
  });
});
