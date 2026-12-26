// Rigo's answer of Pass, Done or Close on the hub closes the items it names, like a card
// pass. Shapes from the items that sat open for days: SharePoint's "Close all four" on Agent
// asks, Precon M3's "Pass" on a question (no card could be posted), Drawings' "Mark #14 done?".
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { answerCloses, closeTargets } from "./answerCloses.mjs";
import { checkPassed } from "./releaseBatches.mjs";
import { changeItems, closeAllAnswered, setAnswersClose } from "./workItems.mjs";

const DEV = "dev-thread-0221";
const at = (minute) => `2026-12-22T13:${String(minute).padStart(2, "0")}:00.000Z`;

const question = (id, text, options, over = {}) => ({
  id,
  kind: "question",
  by: "agent",
  at: at(0),
  text,
  options,
  images: [],
  ...over,
});
const item = (number, over = {}) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "test",
  flagged: true,
  images: [],
  comments: [],
  ...over,
});
const chat = (items, generalAsks = null) => ({
  version: 10,
  humanVersion: 1,
  toldVersion: 10,
  agentSeen: 10,
  items,
  ...(generalAsks ? { generalAsks } : {}),
});
const asksEntry = (comments) => ({
  id: "asks",
  number: 0,
  general: true,
  title: "Agent asks",
  status: "agent",
  images: [],
  comments,
});
let next = 0;
const write = (state, body, by = "Rigo") =>
  changeItems(state, body, {
    at: at(10 + (next += 1)),
    by,
    id: `x${next}`,
    actor: by === "agent" ? DEV : null,
    owner: DEV,
    rigo: by === "Rigo",
  });
const ok = (state, body, by) => {
  const result = write(state, body, by);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const find = (state, number) => state.items.find((entry) => entry.number === number);

beforeEach(() => {
  next = 0;
  setAnswersClose(true);
});
afterEach(() => setAnswersClose(false));

describe("which answers close", () => {
  const answered = (text, options, answer, over = {}) =>
    question("q", text, options, { answer: { text: answer, by: "Rigo", at: at(5) }, ...over });

  it("Pass on a pass-or-fail question, and yes to closing named items", () => {
    expect(answerCloses(answered("Does it all look right?", ["Pass", "Problems"], "Pass"))).toBe(
      "pass",
    );
    expect(answerCloses(answered("Mark #14 done?", ["Done", "Not yet"], "Done"))).toBe("close");
    expect(
      answerCloses(
        answered("Close #4, #8, #9 and #11? All built.", ["Close all four"], "Close all four"),
      ),
    ).toBe("close");
  });

  it("not a step he did, a no, an agent's answer or one relayed from a chat", () => {
    // M7's SSH step: "Done" meant he ran it, not that the item is finished.
    expect(answerCloses(answered("Paste this one line on the box?", ["Done"], "Done"))).toBeNull();
    expect(answerCloses(answered("Mark #14 done?", ["Done", "Not yet"], "Not yet"))).toBeNull();
    expect(answerCloses(answered("Ship it?", ["Pass"], "Pass", {}))).toBe("pass");
    expect(answerCloses(answered("Is it right?", ["Yes", "No"], "Pass"))).toBeNull();
    const agent = answered("Mark #14 done?", ["Done"], "Done");
    agent.answer.by = "agent";
    expect(answerCloses(agent)).toBeNull();
    const relayed = answered("Mark #14 done?", ["Done"], "Done");
    relayed.answer.via = "chat";
    expect(answerCloses(relayed)).toBeNull();
  });

  it("closes the item it is on, or the items it names in this chat", () => {
    const pass = question("q", "#10 is live. Pass it?", ["Pass"], {
      answer: { text: "Pass", by: "Rigo", at: at(5) },
    });
    expect(closeTargets(pass, item(10), [10, 11])).toEqual([10]);
    const all = question("q", "Close #4, #8, #9 and #11?", ["Close all four"], {
      answer: { text: "Close all four", by: "Rigo", at: at(5) },
    });
    expect(closeTargets(all, asksEntry([]), [4, 8, 9, 11, 12])).toEqual([4, 8, 9, 11]);
    expect(closeTargets(all, asksEntry([]), [4, 9])).toEqual([4, 9]);
  });
});

describe("the hub closes them", () => {
  it("his Pass on the item closes it and counts as its passed check", () => {
    const state = chat([
      item(11, {
        status: "waiting",
        hold: { at: at(1), by: "agent", reason: "only closing it is left" },
        comments: [
          question("q11", "Check it end to end: does it look right?", ["Pass", "Problems"]),
        ],
      }),
    ]);
    const after = ok(state, { op: "answer", item: 11, question: "q11", answer: "Pass" });
    const m3 = find(after, 11);
    expect(m3).toMatchObject({ status: "done", answerPass: { text: "Pass", question: "q11" } });
    expect(m3.hold).toBeUndefined();
    expect(m3.comments.at(-1)).toMatchObject({ kind: "info", by: "hub" });
    expect(checkPassed(m3)).toBe(true);
    // A later note doesn't reopen it.
    expect(find(ok(after, { op: "comment", item: 11, text: "nice" }), 11).status).toBe("done");
  });

  it("'Close all four' on Agent asks closes each item it names, at start too", () => {
    const four = [4, 8, 9, 11].map((n) =>
      item(n, { status: "waiting", hold: { at: at(1), by: "agent", reason: "On Rigo" } }),
    );
    const asks = asksEntry([
      question("qc", "Close #4, #8, #9 and #11? All built, tested and live.", ["Close all four"], {
        answer: { text: "Close all four", by: "Rigo", at: at(5) },
      }),
    ]);
    const state = chat([...four, item(12, { status: "agent" })], asks);
    expect(closeAllAnswered({ [DEV]: state }, at(30))).toBe(4);
    expect(state.items.map((entry) => entry.status)).toEqual([
      "done",
      "done",
      "done",
      "done",
      "agent",
    ]);
    // Once applied, never again: an item he reopens stays open.
    find(state, 8).status = "test";
    delete find(state, 8).answerPass;
    expect(closeAllAnswered({ [DEV]: state }, at(31))).toBe(0);
    expect(find(state, 8).status).toBe("test");
  });

  it("leaves an item with an open question, a card newer than his answer, or the flag off", () => {
    const open = item(14, {
      comments: [
        question("q14", "Mark #14 done?", ["Done", "Not yet"], {
          answer: { text: "Done", by: "Rigo", at: at(5) },
        }),
        question("q14b", "Which job next?", ["A", "B"], { at: at(6) }),
      ],
    });
    const newerCard = item(19, {
      comments: [
        question("q19", "Mark #19 done?", ["Done"], {
          answer: { text: "Done", by: "Rigo", at: at(5) },
        }),
        { id: "t19", kind: "test", by: "agent", at: at(7), text: "Look again" },
      ],
    });
    const wroteAfter = item(20, {
      comments: [
        question("q20", "Mark #20 done?", ["Done"], {
          answer: { text: "Done", by: "Rigo", at: at(5) },
        }),
        { id: "n20", kind: "note", by: "Rigo", at: at(8), text: "Still off on Declan", images: [] },
      ],
    });
    const state = chat([open, newerCard, wroteAfter]);
    expect(closeAllAnswered({ [DEV]: state }, at(30))).toBe(0);
    setAnswersClose(false);
    const off = chat([
      item(15, {
        comments: [
          question("q15", "Mark #15 done?", ["Done"], {
            answer: { text: "Done", by: "Rigo", at: at(5) },
          }),
        ],
      }),
    ]);
    expect(closeAllAnswered({ [DEV]: off }, at(30))).toBe(0);
    expect(find(off, 15).status).toBe("test");
  });

  it("a newer card is the check again: his answer no longer passes it", () => {
    const closed = item(10, {
      status: "done",
      answerPass: { at: at(5), text: "Pass", question: "q", on: 10 },
      comments: [{ id: "t", kind: "test", by: "agent", at: at(8), text: "New build" }],
    });
    expect(checkPassed(closed)).toBe(false);
  });
});
