import { expect, it } from "vite-plus/test";

import { auditDesk } from "./audit.mjs";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const ago = (d) => new Date(NOW - d * 86_400_000).toISOString();
const rules = (findings) => findings.map((f) => `${f.kind}: ${f.rule}`);

it("an open chat on a repo is an agent or a ticket's; old-flow chats are flagged", () => {
  const notes = {
    work: { a: { app: "Precon", role: "developer" }, b: { app: "Precon", role: "planner" } },
    tickets: { t1: { agent: "c", state: "open" } },
    projects: { Precon: { machine: "mini" } },
  };
  const chats = [
    { threadId: "a", app: "Precon", title: "Precon: developer", machine: "mini" },
    { threadId: "b", app: "Precon", title: "Planner", machine: "mini" },
    { threadId: "c", app: "Precon", title: "Ticket chat", machine: "mini" },
    { threadId: "d", app: "Precon", title: "Stray chat", machine: "mini" },
  ];
  expect(rules(auditDesk(notes, chats, new Map(), NOW))).toEqual([
    "Chat: Old-flow planner chat still open on mini",
    "Chat: Chat with no agent type",
  ]);
});

it("agents need a home machine and a live chat", () => {
  const notes = {
    work: { a: { app: "SharePoint", role: "developer" } },
    projects: { SharePoint: {} },
  };
  const presence = new Map([["a", { archived: true }]]);
  expect(rules(auditDesk(notes, [], presence, NOW))).toEqual([
    "Agent: developer agent's chat is archived",
    "Agent: Repo has agents but no home machine",
  ]);
});

it("nightly chats pile-up is one finding per machine, and they're not stray chats", () => {
  const chats = [
    { threadId: "n1", app: "Dev", title: "Nightly sync — ZBook", machine: "zbook" },
    { threadId: "n2", app: "Dev", title: "Setup: nightly sync HP-ZBook", machine: "zbook" },
    { threadId: "n3", app: "Dev", title: "Nightly sync — Envy", machine: "envy" },
  ];
  expect(rules(auditDesk({}, chats, new Map(), NOW))).toEqual([
    "Nightly: 2 nightly-sync chats open on zbook",
  ]);
});

it("Work Items: quiet open items and old stashes; held and done ones are fine", () => {
  const notes = {
    workItems: {
      t: {
        app: "Dev",
        items: [
          { number: 1, title: "quiet", status: "agent", updatedAt: ago(5) },
          { number: 2, title: "fresh", status: "agent", updatedAt: ago(1) },
          { number: 3, title: "parked", status: "parked", updatedAt: ago(30) },
          { number: 4, title: "done", status: "done", updatedAt: ago(30) },
          { number: 5, title: "stash", status: "added", stashed: true, updatedAt: ago(20) },
          { number: 6, title: "new stash", status: "added", stashed: true, updatedAt: ago(5) },
        ],
      },
    },
  };
  expect(rules(auditDesk(notes, [], new Map(), NOW))).toEqual([
    "Work item: No update in 5 days",
    "Work item: Stashed and untouched 20 days",
  ]);
});

it("#32: a Support chat is a typed chat, flagged only after a week open", () => {
  const notes = {
    work: {
      s1: { app: "Precon", role: "support", supportSince: ago(9) },
      s2: { app: "Precon", role: "support", supportSince: ago(2) },
      s3: { app: "Precon", role: "support", supportSince: ago(30) },
    },
    projects: { Precon: { machine: "mini" } },
  };
  const chats = [
    { threadId: "s1", app: "Precon", title: "Fix export", machine: "mini" },
    { threadId: "s2", app: "Precon", title: "Fix login", machine: "mini" },
  ];
  // s3 is archived: a finished Support chat isn't a problem.
  const presence = new Map([["s3", { archived: true }]]);
  expect(rules(auditDesk(notes, chats, presence, NOW))).toEqual(["Chat: Support chat open 9 days"]);
});

it("#71: Project and Monitoring are typed chats; only an archived Monitoring chat is flagged", () => {
  const notes = {
    work: {
      p1: { app: "Precon", role: "project", feature: "Bid leveling" },
      p2: { app: "Precon", role: "project", feature: "Old go-live" },
      m1: { app: "Precon", role: "monitoring" },
      m2: { app: "Precon", role: "monitoring" },
    },
    projects: { Precon: { machine: "mini" } },
  };
  const chats = [
    { threadId: "p1", app: "Precon", title: "Go-live", machine: "mini" },
    { threadId: "m1", app: "Precon", title: "Watch", machine: "mini" },
  ];
  const presence = new Map([
    ["p2", { archived: true }],
    ["m2", { archived: true }],
  ]);
  expect(rules(auditDesk(notes, chats, presence, NOW))).toEqual([
    "Agent: monitoring agent's chat is archived",
  ]);
});
