import { expect, it } from "vite-plus/test";

import type { RepoPage } from "../phoneRepos/phoneReposData";
import { ROLE_CHOICES, chatRoleOf, plainLabel, roleHint } from "./chatRole";

const agent = (role: "frontend" | "developer" | "maintenance", threadIds: string[]) => ({
  role,
  name: role,
  threadId: threadIds[0] ?? null,
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  chats: threadIds.map((threadId) => ({
    threadId,
    state: "idle",
    waitingFor: null,
    on: null,
    next: null,
    ask: null,
  })),
});
const ticket = (id: string, agentId: string, state: string) => ({
  id,
  app: "A",
  type: "issue",
  title: `Ticket ${id}`,
  who: null,
  state,
  waitingFor: null,
  agent: agentId,
  createdAt: "",
  updatedAt: "",
});
const page = {
  app: "A",
  roster: [agent("frontend", ["f"]), agent("developer", ["d1", "d2"]), agent("maintenance", [])],
  tickets: [ticket("k1", "t", "closed"), ticket("k2", "t", "working")],
  otherChats: [],
} as unknown as RepoPage;

it("reads a chat's role on its repo: an agent, a ticket's chat or a plain chat (#16)", () => {
  expect(chatRoleOf(page, "d2")).toEqual({ role: "developer", ticket: null });
  const ticketChat = chatRoleOf(page, "t");
  expect(ticketChat).toEqual({ role: null, ticket: { id: "k2", title: "Ticket k2" } });
  expect([plainLabel(ticketChat), roleHint(ticketChat)]).toEqual([
    "Ticket chat",
    "ticket: Ticket k2",
  ]);
  const plain = chatRoleOf(page, "p");
  expect([plain.role, plainLabel(plain), roleHint(plain)]).toEqual([
    null,
    "Plain chat",
    "not one of the repo's agents",
  ]);
  expect(roleHint(chatRoleOf(page, "f"))).toBeNull();
  const closed = { ...page, tickets: [ticket("k1", "t", "closed")] } as RepoPage;
  expect(plainLabel(chatRoleOf(closed, "t"))).toBe("Plain chat");
});

it("reads a Support chat as Support, and offers Support in the type choices (#32)", () => {
  const withSupport = {
    ...page,
    support: [{ threadId: "s", state: "idle", waitingFor: null, on: null, next: null, ask: null }],
  } as unknown as RepoPage;
  expect(chatRoleOf(withSupport, "s").role).toBe("support");
  expect(chatRoleOf(page, "s").role).toBe(null);
  expect(ROLE_CHOICES.map((choice) => choice.role)).toContain("support");
});
