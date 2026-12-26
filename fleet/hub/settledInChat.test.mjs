// What Rigo settled in a chat never comes back to him as "waiting on you". The wordings
// below are the real ones from the Dev platform chat, 24-26 Dec: the pop-up and the item's copy.
import { describe, expect, it } from "vite-plus/test";

import { popupAnswered } from "./chatSettles.mjs";
import { asksAlike, dialogMatch, isConfirmOnly, settledAlready } from "./settledInChat.mjs";
import { changeItems, emptyItems, openAsksOf } from "./workItems.mjs";

const DEV = "dev-thread-0220";
const t = (minute) => `2026-12-26T10:${String(minute).padStart(2, "0")}:00.000Z`;
const choices = (a, b) => ({
  type: "question",
  options: [`${a}: takes ${a}`, `${b}: takes ${b}`],
  rec: a,
  changes: "What gets built",
});
let id = 0;
const write = (state, body, minute, { flags = true, by = "agent", ...more } = {}) =>
  changeItems(state, body, {
    at: t(minute),
    by,
    id: `w${(id += 1)}`,
    actor: DEV,
    owner: DEV,
    role: by === "agent" ? "dev" : "rigo",
    hubFlags: { settledInChat: flags },
    ...more,
  });
const ok = (...args) => {
  const result = write(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const ask = (item, text, a = "Yes", b = "No") => ({
  op: "comment",
  kind: "question",
  item,
  text,
  ...choices(a, b),
});
const start = () =>
  ok(
    ok(emptyItems(), { op: "create", title: "Reviews" }, 0),
    { op: "create", title: "Sandbox" },
    0,
  );
const popup = (questions) => ({ id: `popup:${(id += 1)}`, at: t(30), questions });
const answered = (state, questions, reworded = true) =>
  popupAnswered(state, popup(questions), { at: t(31), by: "Rigo", id: "pop", reworded });

describe("a pop-up answer closes the item's reworded copy", () => {
  const filed = () =>
    ok(
      ok(
        ok(start(), ask("#1", "Which tests are yours?", "Only judgment", "All of them"), 1),
        ask("#1", "When you send a review back, what happens?", "Straight to the helper", "Ask"),
        2,
      ),
      ask("#2", "Which repo pilots the sandbox for a week?", "Data warehouse", "Precon"),
      3,
    );
  const dialog = [
    { question: "#1: Which tests are yours?", answer: "Only judgment (Recommended)" },
    {
      question: "#1: When you send a review back with notes, who acts on it?",
      answer: "Straight to the helper (Recommended)",
    },
    {
      question: "#2: Which repo pilots the new way of working for a week?",
      answer: "Data warehouse",
    },
  ];

  it("closes each copy as Rigo's answer, where exact words alone closed none", () => {
    const before = filed();
    expect(openAsksOf(answered(before, dialog, false).state)).toHaveLength(3);
    const { state, closed } = answered(before, dialog);
    expect(closed).toHaveLength(3);
    expect(openAsksOf(state)).toHaveLength(0);
    const cards = state.items.flatMap((item) => item.comments).filter((c) => c.kind === "question");
    expect(cards.map((c) => c.answer?.by)).toEqual(["Rigo", "Rigo", "Rigo"]);
  });

  it("never closes a copy on another item, or a question it can't tell apart", () => {
    const before = filed();
    const wrongItem = [{ question: "#2: Which tests are yours?", answer: "Only judgment" }];
    expect(openAsksOf(answered(before, wrongItem).state)).toHaveLength(3);
    const twins = ok(
      ok(start(), ask("#1", "Build the sketch now or wait?", "Build", "Wait"), 1),
      ask("#1", "Build the sketch now or wait for marks?", "Go", "Hold"),
      2,
    );
    const unclear = [{ question: "#1: Build the sketch now or wait?", answer: "Something else" }];
    expect(openAsksOf(answered(twins, unclear).state)).toHaveLength(2);
    // The picked choice settles which one it was.
    const picked = [{ question: "#1 Artifacts: build the sketch now, or wait?", answer: "Hold" }];
    const { state } = answered(twins, picked);
    expect(openAsksOf(state).map((a) => a.entry.text)).toEqual(["Build the sketch now or wait?"]);
  });

  it("matches a long pop-up to the item's one-line copy", () => {
    const open = openAsksOf(
      ok(
        start(),
        ask(
          "#1",
          "In a narrow window (about half the screen) the chat switches to its phone layout, which has no button for the new pop-up. Add the button to that layout too?",
          "Add it",
          "Leave it",
        ),
        1,
      ),
    );
    const question =
      "#1 Artifacts button: in a narrow window (about half the screen) the chat switches to its phone layout, which has no Artifacts button. Add the button there too?";
    expect(dialogMatch(question, "Add it (Recommended)", open)?.item.number).toBe(1);
    expect(asksAlike("Round or square corners?", "Which repo pilots the sandbox?")).toBe(false);
  });
});

describe("a confirm-only question is refused once the chat settled it", () => {
  const decided = (state) =>
    ok(state, { op: "decided", item: "#1", text: "Build all five", source: "the chat" }, 5);

  it("never lets an agent ask Rigo to mark an item Done", () => {
    const result = write(
      start(),
      ask("#1", "Mark #1 Done? Its card passed.", "Mark Done", "Keep"),
      6,
    );
    expect(result.error).toMatch(/Done comes from the hub/);
    expect(write(start(), ask("#1", "Mark #1 Done?"), 6, { flags: false }).error).toBeUndefined();
  });

  it("refuses 'Build it?' after a Decided or while Rigo talks in the chat, saying to record it", () => {
    const build = ask("#1", "Build it?", "Build", "Wait");
    const afterDecided = write(decided(start()), build, 6);
    expect(afterDecided.error).toMatch(/items decided #1/);
    const talking = write(start(), build, 6, { rigoSpokeAt: t(1) });
    expect(talking.error).toMatch(/Rigo is talking in this chat/);
    expect(write(start(), build, 6).error).toBeUndefined();
    expect(write(decided(start()), build, 6, { flags: false }).error).toBeUndefined();
    // A real choice is still asked.
    expect(
      write(decided(start()), ask("#1", "Blue or red?", "Blue", "Red"), 6).error,
    ).toBeUndefined();
  });

  it("knows confirm-only wording from a choice", () => {
    for (const text of [
      "Done?",
      "Steps finished?",
      "Confirm the switch-on",
      "Close #4, #8 and #9?",
    ])
      expect(isConfirmOnly(text)).toBe(true);
    for (const text of ["Which repo pilots the sandbox?", "Build it now, or see a sketch first?"])
      expect(isConfirmOnly(text)).toBe(false);
  });
});

describe("the reply backup skips what Rigo already answered", () => {
  const backup = (state, questions, minute, flags = true) =>
    ok(state, { op: "chat-asks", questions }, minute, { flags });
  const chatAsks = (state) => (state.chatAsks ?? []).map((a) => a.text);

  it("leaves out a question he answered on the item, in other words", () => {
    const filed = ok(
      start(),
      ask("#1", "Farmington has 8 packages with no trade: who files them?", "Me", "You"),
      1,
    );
    const answer = ok(
      filed,
      {
        op: "answer",
        item: "#1",
        question: filed.items[0].comments.at(-1).id,
        answer: "Me",
      },
      2,
      { by: "Rigo" },
    );
    const reply = ["#1: File the 8 Farmington packages with no trade yourself, or do I?"];
    expect(chatAsks(backup(answer, reply, 3, false))).toEqual(reply);
    expect(chatAsks(backup(answer, reply, 3))).toEqual([]);
    expect(chatAsks(backup(answer, ["#2: Round or square corners?"], 3))).toHaveLength(1);
  });

  it("leaves out a reply restating an ask filed or answered in the last half hour", () => {
    const general = (text) => ({
      op: "ask-general",
      text,
      ...choices("One release", "Two releases"),
    });
    const filed = ok(
      start(),
      general(
        "Release 10 (Procore offers + Add) still waits for your go, and #453-#456 merged after it. Ship how?",
      ),
      1,
    );
    const restated = [
      "Release 10 still waits for your go, and it predates these merges. Either one goes out first, or both together?",
    ];
    expect(chatAsks(backup(filed, restated, 2))).toEqual([]);
    expect(chatAsks(backup(filed, restated, 2, false))).toEqual(restated);
    // An hour later the same few words are a new question.
    expect(settledAlready(restated[0], filed, "2026-12-26T11:31:00.000Z")).toBe(false);
  });

  it("leaves out a question he answered in the chat's pop-up with no copy filed", () => {
    const { state } = answered(start(), [
      {
        question:
          "Releases with nothing for you to see: keep pressing Deploy, or ship by themselves?",
        answer: "Ship by themselves",
      },
    ]);
    expect(state.chatAnswers).toHaveLength(1);
    const reply = [
      "Plumbing-only releases: keep pressing Deploy yourself, or let them ship by themselves?",
    ];
    expect(settledAlready(reply[0], state, t(40))).toBe(true);
    expect(chatAsks(backup(state, reply, 40))).toEqual([]);
  });
});
