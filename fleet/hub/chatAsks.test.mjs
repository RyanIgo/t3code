import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import { itemAsks } from "./staleAsks.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const at = "2026-12-09T17:00:00.000Z";
const agent = (state, body, id = "a1") => changeItems(state, body, { at, by: "agent", id });
const rigo = (state, body, id = "r1") => changeItems(state, body, { at, by: "rigo@x", id });

describe("questions left only in a chat reply (#54)", () => {
  it("reach the Needs you list as questions, once each", () => {
    let { state } = agent(emptyItems(), {
      op: "chat-asks",
      questions: ["Merge PR #12?", "Pick a colour?"],
    });
    ({ state } = agent(state, { op: "chat-asks", questions: ["Merge PR #12?"] }, "a2"));
    expect(state.chatAsks).toHaveLength(2);
    const { needs } = needsList({ t1: state }, new Map(), Date.parse(at));
    expect(needs.map((need) => need.text)).toEqual(["Merge PR #12?", "Pick a colour?"]);
    expect(needs[0]).toMatchObject({
      kind: "question",
      item: null,
      chatAsk: "a1-0",
      where: "phone",
    });
    expect(itemAsks(state).map((ask) => ask.clear)).toContain(
      "node ~/.claude/skills/dev-desk/desk.mjs items chat-ask-clear a1-0",
    );
  });

  it("send Rigo's answer to the chat and leave the list; got it just dismisses", () => {
    let { state } = agent(emptyItems(), {
      op: "chat-asks",
      questions: ["Merge PR #12?", "Pick a colour?"],
    });
    ({ state } = rigo(state, { op: "chat-ask-answer", chatAsk: "a1-0", answer: "yes, merge" }));
    expect(state.phoneWakes.at(-1).text).toContain("yes, merge");
    ({ state } = rigo(state, { op: "chat-ask-answer", chatAsk: "a1-1" }, "r2"));
    expect(state.phoneWakes).toHaveLength(1);
    expect(needsList({ t1: state }, new Map(), Date.parse(at)).needs).toEqual([]);
  });

  it("can be snoozed by Rigo and cleared only by the agent", () => {
    let { state } = agent(emptyItems(), { op: "chat-asks", questions: ["Merge PR #12?"] });
    expect(rigo(state, { op: "chat-ask-clear", chatAsk: "a1-0" }).error).toBeTruthy();
    ({ state } = rigo(state, {
      op: "chat-ask-snooze",
      chatAsk: "a1-0",
      until: "2026-12-10T09:00:00Z",
    }));
    expect(needsList({ t1: state }, new Map(), Date.parse(at))).toMatchObject({
      needs: [],
      snoozed: 1,
    });
    ({ state } = agent(state, { op: "chat-ask-clear", chatAsk: "a1-0" }, "a3"));
    expect(itemAsks(state)).toEqual([]);
  });
});

describe("questions asked on a Work Item reach Needs you", () => {
  it("lists an open question card, leaves it once answered, and snoozes it", async () => {
    const { needsList } = await import("./needs.mjs");
    const at = "2026-12-09T10:00:00.000Z";
    const state = {
      items: [
        {
          id: "i1",
          number: 54,
          title: "Questions reach you",
          status: "test",
          comments: [
            {
              id: "q1",
              kind: "question",
              at,
              text: "Did it show?",
              options: ["Yes", "No"],
              answer: null,
            },
          ],
        },
      ],
    };
    const now = Date.parse(at) + 1000;
    const [need] = needsList({ t1: state }, new Map(), now).needs;
    expect(need).toMatchObject({
      question: "q1",
      kind: "question",
      options: ["Yes", "No"],
      urgent: true,
    });
    state.items[0].comments[0].snoozedUntil = "2026-12-09T11:00:00.000Z";
    expect(needsList({ t1: state }, new Map(), now)).toMatchObject({ needs: [], snoozed: 1 });
    delete state.items[0].comments[0].snoozedUntil;
    state.items[0].comments[0].answer = { text: "No" };
    expect(needsList({ t1: state }, new Map(), now).needs).toEqual([]);
  });
});

describe("Needs you names the asking agent", () => {
  it("reads the role from the chat's record", async () => {
    const { needsList } = await import("./needs.mjs");
    const state = {
      app: "Precon",
      record: "Precon|developer",
      items: [
        {
          id: "i",
          number: 3,
          title: "T",
          status: "test",
          blocked: { kind: "approval", text: "Go?", at: "2026-12-09T10:00:00Z" },
          comments: [],
        },
      ],
    };
    const [need] = needsList({ t1: state }, new Map(), Date.parse("2026-12-09T11:00:00Z")).needs;
    expect(need).toMatchObject({ app: "Precon", agent: "Developer agent" });
  });
});

describe("what backs a promised follow-up", () => {
  it("counts a running helper or the chat's own open release, nothing else", async () => {
    const { nextBacked } = await import("./staleAsks.mjs");
    expect(nextBacked({ helpers: [{ run: { state: "running" } }] })).toBe(true);
    expect(nextBacked({ deploys: [{ status: "requested" }] })).toBe(true);
    expect(
      nextBacked({ helpers: [{ run: { state: "idle" } }], deploys: [{ status: "done" }] }),
    ).toBe(false);
  });
});
