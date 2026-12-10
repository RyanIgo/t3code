import { expect, it } from "vite-plus/test";

import { sidebarView } from "./sidebarView.mjs";

const chats = [
  { environmentId: "e1", threadId: "t-ticket", app: "Precon" },
  { environmentId: "e1", threadId: "t-front", app: "bizdev" },
  { environmentId: "e2", threadId: "t-other", app: "Precon" },
];
const doc = {
  projects: { Precon: { repo: "cfevans/precon" }, "BizDev Leads": {} },
  tickets: {
    a: {
      id: "a",
      app: "Precon",
      type: "hotfix",
      title: "Export drops alternates",
      state: "you",
      waitingFor: "approve the reply",
      agent: "t-ticket",
    },
    b: { id: "b", app: "BizDev Leads", type: "question", title: "Where is the CSV", state: "you" },
    c: { id: "c", app: "Precon", type: "issue", title: "Old", state: "closed", agent: "t-other" },
  },
  work: { "t-front": { app: "BizDev Leads", role: "frontend", waitingOnRigo: "pick a screen" } },
};

it("puts each chat in its repo's group: ticket, agent role or other", () => {
  const view = sidebarView(structuredClone(doc), chats);
  expect(view.threads).toEqual([
    {
      environmentId: "e1",
      threadId: "t-ticket",
      app: "Precon",
      group: "tickets",
      label: "Hot fix: Export drops alternates",
      waitingFor: "approve the reply",
    },
    {
      environmentId: "e1",
      threadId: "t-front",
      app: "BizDev Leads",
      group: "frontend",
      label: null,
      waitingFor: "pick a screen",
    },
    {
      environmentId: "e2",
      threadId: "t-other",
      app: "Precon",
      group: "other",
      label: null,
      waitingFor: null,
    },
  ]);
});

it("lists tickets waiting on Rigo that have no open chat, and every repo with its GitHub repo", () => {
  const view = sidebarView(structuredClone(doc), chats);
  expect(view.waiting).toEqual([
    {
      id: "b",
      app: "BizDev Leads",
      title: "Question: Where is the CSV",
      waitingFor: "your move",
      at: null,
    },
  ]);
  expect(view.repos).toEqual([
    { app: "BizDev Leads", repo: null },
    { app: "Precon", repo: "cfevans/precon" },
  ]);
});

it("names every open ticket's chat, even one no machine lists (#62)", () => {
  const view = sidebarView(structuredClone(doc), []);
  expect(view.threads).toEqual([]);
  expect(view.ticketChats).toEqual([
    { threadId: "t-ticket", app: "Precon", label: "Hot fix: Export drops alternates" },
  ]);
});
