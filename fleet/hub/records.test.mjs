import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import {
  liveAgentChat,
  projectList,
  projectView,
  setAgentRole,
  updateProject,
} from "./projects.mjs";
import {
  agentModeOf,
  applySeeds,
  currentChat,
  migrateRecords,
  RECORD_SEEDS,
  recordList,
  setRecordTitle,
  updateRecord,
} from "./records.mjs";
import { chatAsks } from "./staleAsks.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems, planWake } from "./workItems.mjs";

const APP = "Dev platform (T3 + agents)";
const BB = "13f73047-fb5b-4ef4-8ebc-eafb36fdee61";
const HP = "mcp:launch:60ae3187e9d10b09ca35fce7c384b33a773057516d30da69255b50714f8139a7";
const DEV = "df0500d8-fbca-4a78-ad6d-8f40e81d0011";
const at = (minute) => `2026-12-08T20:${String(minute).padStart(2, "0")}:00.000Z`;

const step = (state, body, time, by = "Rigo") => {
  const result = changeItems(state, body, { at: time, by, id: `i${time}${body.op}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};

/** Today's hub, as it was: the front-end agent's items on the settled BB-Igo chat. */
function hub() {
  let items = step(emptyItems(), { op: "mode", mode: "realtime" }, at(0));
  for (let n = 1; n <= 28; n += 1) items = step(items, { op: "create", title: `Item ${n}` }, at(0));
  items = step(
    items,
    { op: "create", title: "Work Item / Chat Thread - Ability to Delete" },
    at(1),
  );
  items = step(items, { op: "create", title: "To Do links open in an embedded tab" }, at(1));
  items = step(
    items,
    {
      op: "block",
      type: "blocking",
      item: 29,
      kind: "question",
      text: "Build on HP-ENVY?",
      options: ["Yes: build it on HP-ENVY", "No: build it elsewhere"],
      rec: "Yes",
      changes: "Which machine builds it",
    },
    at(2),
    "agent",
  );
  items = step(
    items,
    {
      op: "comment",
      item: 30,
      kind: "test",
      build: "abc1234",
      preview: "http://localhost:5173/",
      text: "Open a To Do link",
    },
    at(3),
    "agent",
  );
  return {
    projects: {
      [APP]: { app: APP, repo: "cfevans/claude-setup", machine: "rigo-HP-ENVY-TE01-3xxx" },
    },
    work: {
      [BB]: {
        app: APP,
        role: "frontend",
        items: [],
        next: null,
        updatedAt: at(4),
        reconciled: { at: at(4) },
      },
      [DEV]: { app: APP, role: "developer", items: [], next: null, updatedAt: at(1) },
      "old-frontend-chat": { app: APP, role: "frontend", items: [], next: null, updatedAt: at(0) },
    },
    workItems: { [BB]: { ...items, app: APP } },
    backlog: {
      b1: {
        id: "b1",
        app: APP,
        title: "Queued",
        kind: "idea",
        lane: "next",
        queuedFor: { threadId: BB, at: at(5) },
      },
    },
    computerReminders: {
      r1: {
        key: "r1",
        kind: "need",
        threadId: BB,
        itemId: items.items[28].id,
        at: at(5),
        text: "x",
      },
    },
  };
}

describe("agent records (contract step 1)", () => {
  it("are made from existing role assignments and page settings, newest chat per type", () => {
    const doc = hub();
    expect(migrateRecords(doc, at(10))).toBe(2);
    expect(recordList(doc, APP).map((r) => [r.mode, r.chat.threadId, r.repo])).toEqual([
      ["frontend", BB, "cfevans/claude-setup"],
      ["developer", DEV, "cfevans/claude-setup"],
    ]);
    expect(doc.workItems[BB].record).toBe(`${APP}|frontend`);
    expect(migrateRecords(doc, at(11))).toBe(0);
  });

  it("seed Dev platform once: repo, branches, machine and the HP-ENVY front-end chat", () => {
    const doc = hub();
    migrateRecords(doc, at(10));
    expect(applySeeds(doc, RECORD_SEEDS, at(10))).toEqual({ applied: ["dev-platform-2026-12-08"] });
    const [frontend, developer] = recordList(doc, APP);
    expect(frontend).toMatchObject({
      repo: "RyanIgo/t3code",
      repos: ["cfevans/claude-setup"],
      devBranch: "fleet/dev",
      prodBranch: "fleet/main",
      machine: "rigo-HP-ENVY-TE01-3xxx",
      chat: { threadId: HP, environmentId: "fff682e6-cfd5-4bc1-956c-9b3b3d7c5048" },
      test: { port: 5740 },
    });
    expect(frontend.pastChats.map((p) => p.threadId)).toEqual([BB]);
    expect(developer).toMatchObject({ repo: "RyanIgo/t3code", chat: { threadId: DEV } });
    expect(projectView(doc, APP).repo).toBe("RyanIgo/t3code");
    expect(projectList(doc)[0].repo).toBe("RyanIgo/t3code");
    // A later edit sticks: the seed doesn't run again.
    updateRecord(doc, APP, "frontend", { testPort: 5741 }, at(12));
    expect(applySeeds(doc, RECORD_SEEDS, at(13))).toEqual({ applied: [] });
    expect(recordList(doc, APP)[0].test.port).toBe(5741);
  });

  it("validates fields, one port per chat, and one record per chat", () => {
    const doc = hub();
    migrateRecords(doc, at(10));
    expect(updateRecord(doc, APP, "frontend", { repo: "nope" }, at(11)).error).toMatch(/owner/);
    expect(updateRecord(doc, APP, "tester", {}, at(11)).error).toMatch(/mode/);
    expect(updateRecord(doc, APP, "frontend", { testPort: 80 }, at(11)).error).toMatch(/port/);
    expect(updateRecord(doc, APP, "frontend", { tailscaleUrl: "ftp://x" }, at(11)).error).toMatch(
      /http/,
    );
    updateRecord(doc, APP, "frontend", { testPort: 5740 }, at(11));
    expect(updateRecord(doc, APP, "developer", { testPort: 5740 }, at(11)).error).toMatch(
      /already/,
    );
    expect(updateRecord(doc, APP, "developer", { chat: BB }, at(11)).error).toMatch(/already/);
  });

  it("the page's repo and machine switches still work, through the records", () => {
    const doc = hub();
    migrateRecords(doc, at(10));
    updateProject(doc, APP, { repo: "RyanIgo/t3code" }, at(11));
    expect(recordList(doc, APP).map((r) => r.repo)).toEqual(["RyanIgo/t3code", "RyanIgo/t3code"]);
  });

  it("a first chat of a type gets a record; a second one doesn't take it over", () => {
    const doc = { projects: { Precon: { app: "Precon", repo: "cfevans/precon" } } };
    setAgentRole(doc, "Precon", "chat-one-1", "frontend", at(1));
    setAgentRole(doc, "Precon", "chat-two-2", "frontend", at(2));
    expect(recordList(doc, "Precon")).toMatchObject([
      { mode: "frontend", repo: "cfevans/precon", chat: { threadId: "chat-one-1" } },
    ]);
  });
});

describe("routing through the record (contract step 2)", () => {
  function moved() {
    const doc = hub();
    migrateRecords(doc, at(10));
    applySeeds(doc, RECORD_SEEDS, at(10));
    return doc;
  }

  it("moving the front-end record carries open items, #29's open question and test cards", () => {
    const doc = moved();
    expect(doc.workItems[BB]).toBeUndefined();
    const state = doc.workItems[HP];
    expect(state.record).toBe(`${APP}|frontend`);
    expect(state.items.find((i) => i.number === 29).blocked).toMatchObject({
      kind: "question",
      answeredAt: null,
    });
    expect(state.items.find((i) => i.number === 30).comments.at(-1).kind).toBe("test");
    // The Needs you list and the chat's asks name the new chat.
    const chats = new Map([[HP, { environmentId: "fff682e6", title: "HP-ENVY", machine: "hp" }]]);
    const { needs } = needsList(doc.workItems, chats, Date.parse(at(20)));
    expect(needs.map((n) => [n.threadId, n.item.number])).toEqual([[HP, 29]]);
    expect(chatAsks(doc, [], HP).map((a) => a.label)).toEqual(["question on #29"]);
    // The new chat's agent is told once what it now owns.
    expect(state.phoneWakes.at(-1).text).toContain(
      "#29 Work Item / Chat Thread - Ability to Delete",
    );
  });

  it("a plain record change caps the messages as before: only items move keeps them all", () => {
    const doc = { workItems: {}, records: {} };
    updateRecord(doc, APP, "frontend", { chat: { threadId: BB, environmentId: null } }, at(1));
    doc.workItems[BB] = {
      ...emptyItems(),
      phoneWakes: Array.from({ length: 20 }, (_, index) => ({ id: `w${index}`, at: at(1) })),
    };
    updateRecord(doc, APP, "frontend", { chat: { threadId: HP, environmentId: null } }, at(2));
    const wakes = doc.workItems[HP].phoneWakes;
    expect(wakes).toHaveLength(20);
    expect(wakes.some((wake) => wake.kept)).toBe(false);
  });

  it("the old chat gets nothing new: its requests resolve to the new chat, its role is gone", () => {
    const doc = moved();
    expect(currentChat(doc, BB)).toBe(HP);
    expect(currentChat(doc, DEV)).toBe(DEV);
    expect(doc.work[BB].role).toBeUndefined();
    expect(doc.work[BB].retired).toMatchObject({ movedTo: HP });
    expect(doc.work[HP]).toMatchObject({ role: "frontend", app: APP });
    expect(doc.backlog.b1.queuedFor.threadId).toBe(HP);
    expect(doc.computerReminders.r1.threadId).toBe(HP);
    // Rigo's next change wakes the new chat; nothing is keyed to the old one.
    const target = currentChat(doc, BB);
    doc.workItems[target] = step(
      doc.workItems[target],
      { op: "create", title: "New after the move" },
      at(30),
    );
    const woken = planWake(doc.workItems[target], target, at(31));
    expect(woken.wake.id).toContain(HP);
    expect(woken.wake.text).toContain("#31 New after the move");
    expect(Object.keys(doc.workItems)).toEqual([HP]);
  });

  it("queued backlog work goes to the record's chat when it is live", () => {
    const doc = moved();
    const seen = { seenAt: at(20), archived: false, running: false };
    const presence = new Map([
      [HP, seen],
      ["old-frontend-chat", { ...seen, running: true }],
    ]);
    expect(liveAgentChat(doc, APP, "frontend", presence, Date.parse(at(21)))).toBe(HP);
  });

  it("the new chat's own items follow the moved ones with new numbers", () => {
    const doc = hub();
    migrateRecords(doc, at(10));
    doc.workItems[HP] = step(emptyItems(), { op: "create", title: "Mine" }, at(9));
    applySeeds(doc, RECORD_SEEDS, at(10));
    expect(doc.workItems[HP].items.at(-1)).toMatchObject({ number: 31, title: "Mine" });
    expect(doc.workItems[HP].nextNumber).toBe(32);
  });
});

describe("#158: an agent's title", () => {
  it("is set with who and when, trimmed, shown on the roster, and cleared by an empty one", () => {
    const doc = hub();
    migrateRecords(doc, at(10));
    const set = setRecordTitle(doc, APP, "developer", "  Agent   cards: badge ", DEV, at(11));
    expect(set.record.title).toEqual({ text: "Agent cards: badge", by: DEV, at: at(11) });
    // Its other fields stay as they were.
    expect(set.record.chat.threadId).toBe(DEV);
    const roster = projectView(doc, APP).roster;
    expect(roster.find((agent) => agent.role === "developer").title.text).toBe(
      "Agent cards: badge",
    );
    expect(roster.find((agent) => agent.role === "maintenance").title).toBeNull();
    expect(setRecordTitle(doc, APP, "developer", "", "rigo", at(12)).record.title).toBeNull();
  });

  it("makes the record when there is none, and refuses long titles and unknown agents", () => {
    const doc = hub();
    expect(
      setRecordTitle(doc, APP, "maintenance", "Node 22 upgrade", "rigo", at(1)).record,
    ).toMatchObject({
      mode: "maintenance",
      title: { text: "Node 22 upgrade", by: "rigo" },
    });
    expect(setRecordTitle(doc, APP, "maintenance", "x".repeat(61), "rigo", at(2)).error).toMatch(
      /60/,
    );
    expect(setRecordTitle(doc, APP, "support", "Hot fix", "rigo", at(2)).error).toMatch(
      /mode is one of/,
    );
    expect(setRecordTitle(doc, APP, "developer", 5, "rigo", at(2)).error).toMatch(/text/);
  });
});

describe("#211: which repo agent a chat works for", () => {
  const doc = {
    records: {
      "Data warehouse|developer": {
        app: "Data warehouse",
        mode: "developer",
        chat: { threadId: "thread-dev-1" },
        pastChats: [],
      },
    },
    work: { "thread-fe-1": { role: "frontend" }, "thread-sup-1": { role: "support" } },
  };

  it("reads the record's mode, else the role the chat set", () => {
    expect(agentModeOf(doc, "thread-dev-1")).toBe("developer");
    expect(agentModeOf(doc, "thread-fe-1")).toBe("frontend");
    expect(agentModeOf(doc, "thread-sup-1")).toBeNull();
    expect(agentModeOf(doc, "thread-none")).toBeNull();
  });

  it("gives a helper its dev thread's mode", () => {
    const parentOf = (id) => (id === "thread-helper" ? "thread-dev-1" : null);
    expect(agentModeOf(doc, "thread-helper", parentOf)).toBe("developer");
    expect(agentModeOf(doc, "thread-other", parentOf)).toBeNull();
  });
});
