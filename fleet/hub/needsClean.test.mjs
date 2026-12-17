import { describe, expect, it } from "vite-plus/test";

import { itemsHome } from "./itemsHome.mjs";
import { needsList } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { sidebarView } from "./sidebarView.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

// the audit's nine defects on the one waiting-on-you list, each against the flag's rules
// (`clean`), with the old behaviour shown where it differs.
const now = Date.parse("2026-12-15T16:00:00.000Z");
const at = "2026-12-15T15:00:00.000Z";
const item = (number, extra = {}) => ({
  id: `i${number}`,
  number,
  title: `Item ${number}`,
  status: "agent",
  comments: [],
  ...extra,
});
const approval = (text, extra = {}) => ({
  kind: "approval",
  text,
  at,
  answeredAt: null,
  options: [],
  ...extra,
});
const chats = new Map([
  ["dev", { environmentId: "e1", title: "Materials: developer", machine: "BB" }],
  ["ticket-chat", { environmentId: "e1", title: "Scheduler: runs jobs", machine: "BB" }],
  ["helper", { environmentId: "e1", title: "helper", machine: "BB" }],
]);
const clean = { clean: true };
// A chat with deploy #1 running.
const running = (state) => ({
  ...state,
  deploys: [
    {
      id: "d1",
      number: 1,
      status: "running",
      urgency: "now",
      steps: [],
      items: [],
      prs: [],
      requestedAt: at,
      startedAt: at,
    },
  ],
});
const ids = (list) => list.needs.map((need) => need.id);

describe("#152 the one list's rules", () => {
  it("1. a block on a Done item stays off (Materials #3)", () => {
    const workItems = {
      dev: {
        record: "materials|developer",
        items: [item(3, { status: "done", blocked: approval("Go-ahead to deploy: PO close") })],
      },
    };
    expect(ids(needsList(workItems, chats, now))).toEqual(["dev:i3"]);
    expect(ids(needsList(workItems, chats, now, new Map(), [], clean))).toEqual([]);
  });

  it("2. a deploy hold offers Approve and Decline, typed pre-release, old holds included", () => {
    const workItems = {
      dev: {
        record: "materials|developer",
        items: [item(3, { blocked: approval("Go-ahead to deploy: PO close") })],
      },
    };
    const [need] = needsList(workItems, chats, now, new Map(), [], clean).needs;
    expect(need).toMatchObject({ options: ["Approve", "Decline"], type: "pre-release" });
    // and deploy-wait writes them that way under the flag
    let state = changeItems(
      emptyItems(),
      { op: "create", title: "PO close" },
      { at, by: "Rigo", id: "c1" },
    ).state;
    state = running(state);
    const held = changeItems(
      state,
      { op: "deploy-wait", text: "PO close goes accounting-only", item: 1 },
      { at, by: "agent", id: "w1" },
    );
    expect(held.error).toBeUndefined();
    expect(held.state.items[0].blocked).toMatchObject({
      options: ["Approve", "Decline"],
      type: "pre-release",
    });
  });

  it("3. an item approval that only echoes a batch is the batch's entry (Custom portal #5)", () => {
    const workItems = {
      "ticket-chat": {
        items: [item(5, { blocked: approval("Approve deploy batch #6: SoE crash fix") })],
        batches: [
          {
            id: "b6",
            number: 6,
            status: "proposed",
            items: [5],
            notPassed: [5],
            summary: "SoE",
            proposedAt: at,
          },
        ],
      },
    };
    expect(ids(needsList(workItems, chats, now)).toSorted()).toEqual([
      "ticket-chat:batch-b6",
      "ticket-chat:i5",
    ]);
    expect(ids(needsList(workItems, chats, now, new Map(), [], clean))).toEqual([
      "ticket-chat:batch-b6",
    ]);
  });

  it("4. a deploy that changed nothing isn't a failed deploy, and can't be recorded as one", () => {
    const workItems = {
      dev: {
        items: [],
        deploys: [
          {
            id: "d3",
            number: 3,
            status: "failed",
            summary: "No change made: inherited",
            finishedAt: at,
          },
        ],
      },
    };
    expect(ids(needsList(workItems, chats, now))).toEqual(["dev:deploy-d3"]);
    expect(ids(needsList(workItems, chats, now, new Map(), [], clean))).toEqual([]);
    const state = running(emptyItems());
    const refused = changeItems(
      state,
      { op: "deploy-failed", text: "No change made: the setting was inherited" },
      { at, by: "agent", id: "f1" },
    );
    expect(refused.error).toMatch(/deploy done "No change/);
  });

  it("5. Allow / Decline and chat-reply asks walk the Answer tab and count as questions", () => {
    const workItems = {
      dev: {
        record: "sharepoint|developer",
        items: [],
        chatAsks: [{ id: "a1", text: "Allow? Delete #14", options: ["Allow", "Decline"], at }],
      },
    };
    const before = needsView(workItems, chats, [], now);
    expect(before.asks).toEqual([]);
    const after = needsView(workItems, chats, [], now, {}, new Map(), [], clean);
    expect(after.asks).toEqual([
      expect.objectContaining({
        chatAsk: "a1",
        options: ["Allow", "Decline"],
        app: "sharepoint",
        item: expect.objectContaining({ number: 0 }),
      }),
    ]);
    expect(after.count.byRepo.sharepoint).toMatchObject({ answer: 1, total: 1 });
  });

  it("6. ticket chats, helpers and extra dev chats count for their repo, grouped under ticket, dev thread or agent", () => {
    const question = (id) => ({
      id,
      kind: "question",
      text: "Which?",
      options: ["A", "B"],
      at,
      by: "agent",
    });
    const workItems = {
      dev: { record: "custom|developer", items: [item(1, { comments: [question("q1")] })] },
      "ticket-chat": { items: [item(2, { comments: [question("q2")] })] },
      helper: { items: [item(3, { comments: [question("q3")] })] },
      other: { app: "custom", items: [item(4, { comments: [question("q4")] })] },
    };
    const tickets = [
      { id: "t1", app: "custom", title: "Scheduler", state: "working", agent: "ticket-chat" },
    ];
    const parentOf = (threadId) => (threadId === "helper" ? "dev" : null);
    const apps = new Map([["custom", "custom"]]);
    const list = needsList(workItems, chats, now, apps, [], { clean: true, tickets, parentOf });
    const place = Object.fromEntries(
      list.needs.map((need) => [need.threadId, [need.repo, need.group.kind, need.group.key]]),
    );
    expect(place).toEqual({
      dev: ["custom", "agent", "agent:developer"],
      "ticket-chat": ["custom", "ticket", "ticket:t1"],
      helper: ["custom", "helper", "chat:dev"],
      other: ["custom", "chat", "chat:other"],
    });
    expect(list.count.byRepo.custom).toMatchObject({ answer: 4, total: 4 });
  });

  it("an auditor's finding counts under its audited chat's repo, so the repos add up to Me", () => {
    const workItems = {
      dev: { record: "materials|developer", items: [item(1, { blocked: approval("OK?") })] },
      helper: { record: null, items: [] },
    };
    const finding = (id, auditedChat) => ({
      id,
      threadId: "accountability",
      auditedChat,
      app: null,
      kind: "issue",
      text: "Auditor: a claim",
      options: ["Resolved", "Wrong"],
      at,
    });
    const extra = [finding("f1", "dev"), finding("f2", "helper"), finding("f3", "gone")];
    const parentOf = (threadId) => (threadId === "helper" ? "dev" : null);
    const options = { clean: true, parentOf, findingRepo: true };
    const list = needsList(workItems, chats, now, new Map(), extra, options);
    const repoOf = Object.fromEntries(list.needs.map((need) => [need.id, need.repo]));
    expect(repoOf).toMatchObject({ f1: "materials", f2: "materials" });
    expect(repoOf.f3).toBeUndefined();
    expect(list.count.total).toBe(4);
    expect(list.count.byRepo.materials).toMatchObject({ problems: 2, total: 3 });
  });

  it("7. items-home names a chat's repo the way Needs you does", () => {
    const workItems = {
      dev: {
        record: "materials|developer",
        app: "Old project name",
        items: [item(1, { blocked: approval("Ship?", { options: ["Yes", "No"] }) })],
      },
    };
    expect(itemsHome(workItems, chats, now).repos[0].app).toBe("Old project name");
    expect(
      itemsHome(workItems, chats, now, null, { clean: true, apps: new Map() }).repos[0].app,
    ).toBe("materials");
  });

  it("8. a row says how many questions it holds (Agent asks with three is three)", () => {
    const question = (id) => ({
      id,
      kind: "question",
      text: "Which?",
      options: ["A", "B"],
      at,
      by: "agent",
    });
    const workItems = {
      dev: {
        record: "warehouse|developer",
        items: [],
        generalAsks: {
          ...item(0, { title: "Agent asks", general: true }),
          comments: [question("a"), question("b"), question("c")],
        },
      },
    };
    const [row] = itemsHome(workItems, chats, now, null, { clean: true }).repos[0].chats[0]
      .needsYou;
    expect(row.questions).toBe(3);
  });

  it("9. the side panel no longer reads the retired work.waitingOnRigo", () => {
    const doc = {
      work: { dev: { role: "developer", app: "materials", waitingOnRigo: "old text" } },
    };
    const open = [{ environmentId: "e1", threadId: "dev", app: "materials" }];
    expect(sidebarView(doc, open).threads[0].waitingFor).toBe("old text");
    expect(sidebarView(doc, open, { clean: true }).threads[0].waitingFor).toBeNull();
  });
});
