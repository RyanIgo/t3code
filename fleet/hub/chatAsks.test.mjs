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
