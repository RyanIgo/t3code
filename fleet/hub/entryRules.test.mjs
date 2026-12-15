import { describe, expect, it } from "vite-plus/test";

import { needsList, twinAnswers } from "./needs.mjs";
import { sameQuestion } from "./needTypes.mjs";
import { addTicket, updateTicket } from "./projects.mjs";
import { ticketOnYou } from "./ticketAsk.mjs";
import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

// The entry rules (hub flag entryRules): every question or approval carries its choices, what
// each does, a recommendation and what it changes; statuses go to History; twins merge; entries
// leave once their item is Done or parked.
const now = Date.parse("2026-12-15T16:00:00.000Z");
const at = "2026-12-15T15:00:00.000Z";
const on = { hubFlags: { entryRules: true } };
const agent = (id, extra = {}) => ({ at, by: "agent", id, ...extra });
const rigo = (id) => ({ at, by: "Rigo", id });
const chats = new Map([
  ["dev", { environmentId: "e1", title: "Warehouse: developer", machine: "BB" }],
  ["other", { environmentId: "e1", title: "Warehouse: live tests", machine: "BB" }],
]);

/** A chat with item #1, made by Rigo. */
function withItem() {
  return changeItems(emptyItems(), { op: "create", title: "PO close" }, rigo("c1")).state;
}

const goodAsk = {
  op: "comment",
  item: "#1",
  kind: "question",
  text: "Ship the new search to everyone?",
  options: [
    "Switch everyone: all users get it today",
    "Keep it for you: only you see it until Friday",
    "Skip / decide later",
  ],
  type: "question",
  rec: "Switch everyone",
  changes: "Who sees the new search on the live app",
};

describe("entry rules: what a question or approval must carry", () => {
  it("refuses a question whose choices don't say what they do, and says how", () => {
    const result = changeItems(
      withItem(),
      { ...goodAsk, options: ["Yes", "No"] },
      { ...agent("q1"), ...on },
    );
    expect(result.error).toMatch(/Say what each choice does/);
    // with the flag off the old rule stands: two bare options pass
    expect(
      changeItems(withItem(), { ...goodAsk, options: ["Yes", "No"] }, agent("q1")).error,
    ).toBeUndefined();
  });

  it("refuses one without a recommendation among its choices, or without what it changes", () => {
    expect(
      changeItems(withItem(), { ...goodAsk, rec: undefined }, { ...agent("q1"), ...on }).error,
    ).toMatch(/Recommend one of the choices/);
    expect(
      changeItems(withItem(), { ...goodAsk, rec: "Something else" }, { ...agent("q1"), ...on })
        .error,
    ).toMatch(/Recommend one of the choices/);
    expect(
      changeItems(withItem(), { ...goodAsk, changes: "" }, { ...agent("q1"), ...on }).error,
    ).toMatch(/Say what it changes/);
  });

  it("files a full question with its choices, pick and what it changes, Skip kept as a button", () => {
    const { state } = changeItems(withItem(), goodAsk, { ...agent("q1"), ...on });
    const card = state.items[0].comments.find((c) => c.kind === "question");
    expect(card).toMatchObject({
      options: ["Switch everyone", "Keep it for you", "Skip / decide later"],
      rec: "Switch everyone",
      changes: "Who sees the new search on the live app",
    });
    expect(card.choices[0]).toEqual({
      label: "Switch everyone",
      does: "all users get it today",
    });
    const [need] = needsList({ dev: state }, chats, now, new Map(), [], { rules: true }).needs;
    expect(need).toMatchObject({ changes: card.changes, choices: card.choices, rec: card.rec });
  });

  it("holds an approval block to the same rule; a stuck block needs no choices", () => {
    const approval = {
      op: "block",
      item: "#1",
      kind: "approval",
      text: "Turn on the new PO permissions?",
      options: ["Approve"],
    };
    expect(changeItems(withItem(), approval, { ...agent("b1"), ...on }).error).toMatch(
      /at least two choices/,
    );
    const stuck = { op: "block", item: "#1", kind: "stuck", text: "CI is down", type: "blocking" };
    expect(changeItems(withItem(), stuck, { ...agent("b2"), ...on }).error).toBeUndefined();
  });

  it("holds Agent asks to the rule too", () => {
    const body = {
      op: "ask-general",
      text: "Push to production?",
      options: ["Yes", "No"],
      type: "question",
    };
    expect(changeItems(emptyItems(), body, { ...agent("g1"), ...on }).error).toMatch(
      /Say what each choice does/,
    );
  });
});

describe("entry rules: a status is History, not an ask", () => {
  it("--type info writes an 'info' entry on the item and nothing on Needs you", () => {
    for (const body of [
      {
        op: "comment",
        item: "#1",
        kind: "question",
        text: "PR #99 merged, nothing left",
        type: "info",
      },
      { op: "block", item: "#1", kind: "approval", text: "Tap Done: PR merged", type: "info" },
    ]) {
      const { state, comment } = changeItems(withItem(), body, { ...agent("i1"), ...on });
      expect(comment).toMatchObject({ kind: "info", text: body.text });
      expect(state.items[0].blocked).toBeUndefined();
      expect(needsList({ dev: state }, chats, now, new Map(), [], { rules: true }).needs).toEqual(
        [],
      );
    }
  });
});

describe("entry rules: batches and deploy holds are built from the batch", () => {
  const batched = () => ({
    ...withItem(),
    batches: [
      {
        id: "b6",
        number: 6,
        status: "proposed",
        summary: "SoE crash fix",
        items: [1],
        notPassed: [1],
        proposedAt: at,
        log: [],
      },
    ],
  });

  it("a proposed batch says what Approve and Decline do and what goes live", () => {
    const [need] = needsList({ dev: batched() }, chats, now, new Map(), [], {
      rules: true,
    }).needs;
    expect(need.options).toEqual(["Approve", "Decline"]);
    expect(need.choices.map((c) => c.label)).toEqual(["Approve", "Decline"]);
    expect(need.changes).toBe("Goes live: #1 PO close");
    expect(need.why).toMatch(/#1 hasn't passed/);
  });

  it("a deploy hold carries Approve / Decline, what goes live and the agent's why", () => {
    const state = {
      ...batched(),
      deploys: [
        {
          id: "d1",
          number: 1,
          status: "running",
          batch: "b6",
          steps: [],
          items: [1],
          prs: [],
          requestedAt: at,
          startedAt: at,
        },
      ],
    };
    const { state: held } = changeItems(
      state,
      { op: "deploy-wait", text: "it changes who can close a PO", item: 1 },
      { ...agent("w1"), ...on },
    );
    expect(held.items[0].blocked).toMatchObject({
      options: ["Approve", "Decline"],
      type: "pre-release",
      why: "it changes who can close a PO",
      changes: "Goes live with batch #6: SoE crash fix — #1 PO close",
    });
  });
});

describe("entry rules: the same question from two chats is one entry", () => {
  const ask = (text, id) =>
    changeItems(
      emptyItems(),
      {
        op: "ask-general",
        text,
        options: ["Yes: limit it to main", "No: any branch may use it"],
        type: "question",
        rec: "Yes",
        changes: "Which workflows the HP Envy runner takes",
      },
      { ...agent(id), ...on },
    ).state;
  const workItems = () => ({
    dev: {
      ...ask("HP Envy CI machine: limit it to main-branch workflows (runner group)?", "g1"),
      record: "warehouse|developer",
    },
    other: {
      ...ask(
        "Limit the HP Envy warehouse runner to main-branch workflows via a runner group?",
        "g2",
      ),
      record: "warehouse|",
      at: "2026-12-15T15:30:00.000Z",
    },
  });

  it("merges them in the list and the count, the later one riding as alsoFrom", () => {
    const list = needsList(workItems(), chats, now, new Map(), [], { rules: true });
    expect(list.needs).toHaveLength(1);
    expect(list.count.total).toBe(1);
    expect(list.needs[0].alsoFrom).toHaveLength(1);
    // the flag off keeps both
    expect(needsList(workItems(), chats, now).needs).toHaveLength(2);
    // and the phone's Answer tab walks it once
    const view = needsView(workItems(), chats, [], now, {}, new Map(), [], { rules: true });
    expect(view.asks).toHaveLength(1);
  });

  it("an answer to one answers its twin; a skip answers nothing else", () => {
    const list = needsList(workItems(), chats, now, new Map(), [], { rules: true });
    const [kept] = list.needs;
    const [twin] = kept.alsoFrom;
    const body = { op: "answer", item: kept.item.id, question: kept.question, answer: "Yes" };
    expect(twinAnswers(list.needs, kept.threadId, body)).toEqual([
      {
        threadId: twin.threadId,
        body: { op: "answer", item: twin.item.id, question: twin.question, answer: "Yes" },
      },
    ]);
    expect(
      twinAnswers(list.needs, kept.threadId, { ...body, answer: "Skip / decide later" }),
    ).toEqual([]);
  });

  it("tells different questions apart", () => {
    expect(
      sameQuestion(
        "HP Envy CI machine: how do you give sudo so the helper can install the runner?",
        "HP Envy CI machine: limit it to main-branch workflows (runner group), if the plan allows?",
      ),
    ).toBe(false);
  });
});

describe("entry rules: entries leave when the item is Done or parked", () => {
  it("parking clears what was raised, open questions and Allow asks about it, on its History", () => {
    let { state } = changeItems(withItem(), goodAsk, { ...agent("q1"), ...on });
    state = changeItems(
      state,
      {
        op: "block",
        item: "#1",
        kind: "question",
        text: "Which table?",
        options: ["Orders: the PO table", "Lines: the PO line table"],
        type: "question",
        rec: "Orders",
        changes: "Where the close flag lives",
      },
      { ...agent("b1"), ...on },
    ).state;
    state.chatAsks = [
      {
        id: "a1",
        text: "Allow? Delete #1 PO close",
        at,
        answeredAt: null,
        options: ["Allow", "Decline"],
        pending: { body: { op: "remove", item: "#1" }, actor: "dev", at },
      },
    ];
    expect(needsList({ dev: state }, chats, now).needs).toHaveLength(3);
    // the old rule refuses parking an item with a question open; the entry rules settle it
    expect(
      changeItems(
        state,
        { op: "status", item: "#1", status: "parked", reason: "after Friday" },
        agent("s0"),
      ).error,
    ).toBeTruthy();
    const parked = changeItems(
      state,
      { op: "status", item: "#1", status: "parked", reason: "after Friday" },
      { ...agent("s1"), ...on },
    ).state;
    expect(parked.items[0].blocked).toBeUndefined();
    expect(parked.chatAsks[0].answeredAt).toBe(at);
    const history = parked.items[0].comments.find((c) => c.kind === "info");
    expect(history.text).toMatch(/item is parked/);
    expect(needsList({ dev: parked }, chats, now).needs).toEqual([]);
  });

  it("a Done item's leftover block stays off the list", () => {
    const state = withItem();
    state.items[0].status = "done";
    state.items[0].blocked = {
      kind: "approval",
      text: "Go-ahead to deploy: PO close",
      at,
      answeredAt: null,
      options: [],
    };
    expect(needsList({ dev: state }, chats, now).needs).toHaveLength(1);
    expect(needsList({ dev: state }, chats, now, new Map(), [], { rules: true }).needs).toEqual([]);
  });
});

describe("entry rules: tickets on Rigo count through a real question", () => {
  /** A doc with ticket t1 on Custom portal, taken by chat "ticket-chat". */
  function withTicket() {
    const doc = { workItems: {} };
    addTicket(
      doc,
      { app: "Custom portal", type: "request", title: "Scheduler runs jobs" },
      at,
      "t1",
    );
    updateTicket(doc, "t1", { agent: "ticket-chat" }, at, null);
    return doc;
  }
  const ticketChats = new Map([["ticket-chat", { title: "Scheduler: runs jobs" }]]);

  it("files the ticket's question on its chat, so the list has it under the ticket's repo", () => {
    const doc = withTicket();
    const result = ticketOnYou(
      doc,
      "t1",
      {
        state: "you",
        waitingFor: "Turn on the nightly run?",
        ask: {
          text: "Turn on the nightly run?",
          options: ["Turn it on: jobs run at 2am from tonight", "Wait: nothing runs until Monday"],
          rec: "Turn it on",
          changes: "Whether the scheduler runs jobs overnight",
        },
      },
      at,
      "a1",
    );
    expect(result.ticket).toMatchObject({ state: "you", waitingFor: "Turn on the nightly run?" });
    const list = needsList(doc.workItems, ticketChats, now, new Map(), [], {
      rules: true,
      clean: true,
      tickets: Object.values(doc.tickets),
    });
    expect(list.needs).toHaveLength(1);
    expect(list.needs[0]).toMatchObject({
      repo: "Custom portal",
      group: { kind: "ticket", ticket: "t1" },
      rec: "Turn it on",
    });
    expect(list.count.byRepo["Custom portal"].total).toBe(1);
  });

  it("refuses a ticket question without what each choice does", () => {
    const result = ticketOnYou(
      withTicket(),
      "t1",
      { state: "you", ask: { text: "Go?", options: ["Yes", "No"], rec: "Yes", changes: "x" } },
      at,
      "a1",
    );
    expect(result.error).toMatch(/Say what each choice does/);
  });

  it("with no question, the line goes on the ticket's History and the ticket isn't on him", () => {
    const doc = withTicket();
    const result = ticketOnYou(doc, "t1", { state: "you", waitingFor: "DNS is pointed" }, at, "s1");
    expect(result.info).toBe(true);
    expect(result.ticket.state).not.toBe("you");
    expect(result.ticket.steps.at(-1).text).toBe("For Rigo (no question): DNS is pointed");
  });

  it("a ticket chat already asking him keeps the ticket on him", () => {
    const doc = withTicket();
    doc.workItems["ticket-chat"] = changeItems(
      emptyItems(),
      {
        op: "ask-general",
        text: "Which branch deploys?",
        options: ["main: the default branch", "ryan: today's branch"],
        type: "question",
        rec: "main",
        changes: "What production runs",
      },
      { ...agent("g1"), ...on },
    ).state;
    const result = ticketOnYou(doc, "t1", { state: "you", waitingFor: "branch" }, at, "s1");
    expect(result.ticket.state).toBe("you");
  });
});

describe("entry rules: a chat blocked on a prompt in T3 is on the list", () => {
  const waiting = [
    {
      threadId: "fe",
      requestId: "r1",
      kind: "user_input",
      at,
      title: "Front-end",
      app: "Custom portal",
    },
  ];

  it("lists it with its repo as waiting in the chat, and counts it", () => {
    const list = needsList({}, new Map(), now, new Map(), [], {
      rules: true,
      clean: true,
      waiting,
    });
    expect(list.needs).toEqual([
      expect.objectContaining({
        id: "fe:waiting-r1",
        repo: "Custom portal",
        app: "Custom portal",
        chatWaiting: "r1",
        type: "blocking",
        text: "Waiting in the chat for your answer",
      }),
    ]);
    expect(list.count.byRepo["Custom portal"].total).toBe(1);
    // the flag off lists nothing
    expect(needsList({}, new Map(), now, new Map(), [], { waiting }).needs).toEqual([]);
  });

  it("isn't listed again when the chat already has an entry", () => {
    const state = changeItems(withItem(), goodAsk, { ...agent("q1"), ...on }).state;
    const list = needsList({ fe: state }, new Map(), now, new Map(), [], {
      rules: true,
      waiting,
    });
    expect(list.needs.map((need) => need.id)).not.toContain("fe:waiting-r1");
  });
});
