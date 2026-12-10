import { describe, expect, it } from "vite-plus/test";

import {
  type NeedsList,
  needAnswerBody,
  needContext,
  needLink,
  needsOfChat,
  needSnoozeBody,
  needSource,
} from "./needsData";

describe("Needs you entries", () => {
  it("lead with repo, then agent, then Work Item", () => {
    const need = {
      app: "Dev platform (T3 + agents)",
      chat: "Front-end developer",
      item: { number: 53, title: "Screen: Hub test sheet" },
    };
    expect(needContext(need)).toBe(
      "Dev platform (T3 + agents) › Front-end developer › #53 Screen: Hub test sheet",
    );
    expect(needSource({ app: "Precon", chat: "Precon" })).toEqual(["Precon"]);
    expect(needSource({ app: null, chat: "A chat" })).toEqual(["A chat"]);
    expect(needSource({ app: "Precon", agent: "Developer agent", chat: "Fix export" })).toEqual([
      "Precon",
      "Developer agent",
    ]);
  });

  it("answer and snooze a Work Item question as that question", () => {
    const need = { question: "q1", item: { id: "i1" } };
    expect(needAnswerBody(need, "Yes")).toEqual({
      op: "answer",
      item: "i1",
      question: "q1",
      answer: "Yes",
    });
    expect(needSnoozeBody(need, new Date("2026-12-09T12:00:00Z"))).toMatchObject({
      op: "question-snooze",
      question: "q1",
    });
  });
});

describe("Auditor findings (#80)", () => {
  it("answer as resolved or wrong on the finding", () => {
    const need = { finding: "f1", item: null };
    expect(needAnswerBody(need, "Wrong")).toEqual({
      op: "finding-resolve",
      finding: "f1",
      outcome: "wrong",
    });
    expect(needAnswerBody(need, "got it")).toMatchObject({ outcome: "resolved" });
  });
});

describe("Deployed notice (#84)", () => {
  it("seeing it clears it on the hub (deploy-ack), not a block answer", () => {
    expect(needAnswerBody({ deployed: "d7", item: null }, "seen")).toEqual({
      op: "deploy-ack",
      deploy: "d7",
    });
  });
});

describe("Open item (#58)", () => {
  it("goes to the Work Item, else the chat, else nowhere", () => {
    expect(needLink({ threadId: "t 1", environmentId: "env", item: { number: 58 } })).toEqual({
      href: "/env/t%201?item=58",
      label: "Open item",
    });
    expect(needLink({ threadId: "t1", environmentId: "env", item: null })).toEqual({
      href: "/env/t1",
      label: "Open chat",
    });
    expect(needLink({ threadId: "t1", environmentId: null, item: null })).toBeNull();
  });

  it("opens an item whose chat no machine has on the hub's Work Items page (#61)", () => {
    expect(needLink({ threadId: "t 1", environmentId: null, item: { number: 2 } })).toEqual({
      href: "/hub/items?thread=t%201&item=2",
      label: "Open item",
    });
  });
});

describe("needsOfChat", () => {
  it("keeps only what this chat raised, with no snoozed count from other chats", () => {
    const list = {
      needs: [
        { id: "a", threadId: "t1" },
        { id: "b", threadId: "t2" },
      ],
      snoozed: 4,
      reminders: [
        { key: "r1", threadId: "t1" },
        { key: "r2", threadId: null },
      ],
    } as unknown as NeedsList;
    const mine = needsOfChat(list, "t1");
    expect(mine.needs.map((need) => need.id)).toEqual(["a"]);
    expect(mine.reminders?.map((reminder) => reminder.key)).toEqual(["r1"]);
    expect(mine.snoozed).toBe(0);
    expect(needsOfChat({ needs: [], snoozed: 0 }, "t1").reminders).toEqual([]);
  });
});
