import { Option, Schema } from "effect";

import { createHubResource } from "../hubResource";
import { bestChat, chatWhere } from "./chatPresence";
import { type Hotfix, type PhoneNow, TicketSummarySchema } from "../phoneNow/phoneNowData";
import { changeWorkItems } from "../workItems/workItemsStore";

/**
 * Fleet fork (#8): the phone's Repos tab and repo page, read from the hub's GET /fleet/home and
 * GET /fleet/projects/<app> (fleet/hub/projects.mjs). Only the fields the phone shows.
 */
const AgentChat = Schema.Struct({
  threadId: Schema.String,
  state: Schema.String,
  waitingFor: Schema.NullOr(Schema.String),
  on: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Schema.String),
  ask: Schema.NullOr(Schema.String),
  /** On the repo page only: what its machine last reported. */
  title: Schema.optional(Schema.NullOr(Schema.String)),
  machine: Schema.optional(Schema.NullOr(Schema.String)),
  environmentId: Schema.optional(Schema.NullOr(Schema.String)),
  /** When its machine last reported, whether it's archived, and whether a run is going (Steer). */
  seenAt: Schema.optional(Schema.NullOr(Schema.String)),
  archived: Schema.optional(Schema.Boolean),
  running: Schema.optional(Schema.Boolean),
  /** #15: backlog items queued on this chat for its downtime, oldest first. */
  queued: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String, at: Schema.String })),
  ),
});
const Agent = Schema.Struct({
  role: Schema.Literals(["frontend", "developer", "maintenance"]),
  name: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  state: Schema.String,
  waitingFor: Schema.NullOr(Schema.String),
  on: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Schema.String),
  ask: Schema.NullOr(Schema.String),
  chats: Schema.Array(AgentChat),
});
const Ticket = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  type: Schema.String,
  title: Schema.String,
  who: Schema.NullOr(Schema.String),
  state: Schema.String,
  waitingFor: Schema.NullOr(Schema.String),
  agent: Schema.NullOr(Schema.String),
  outcome: Schema.optional(Schema.NullOr(Schema.String)),
  /** What the ticket view shows (#13); older hubs leave them out. */
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  link: Schema.optional(Schema.NullOr(Schema.String)),
  steps: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String, at: Schema.String }))),
  messages: Schema.optional(
    Schema.Array(Schema.Struct({ from: Schema.String, text: Schema.String, at: Schema.String })),
  ),
  summary: Schema.optional(Schema.NullOr(TicketSummarySchema)),
  /** Its agent chat's title and machine, from the machines' last reports. */
  agentChat: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        title: Schema.NullOr(Schema.String),
        machine: Schema.NullOr(Schema.String),
        environmentId: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
/** #16: an open chat on the repo that isn't one of its agents; a ticket's chat names it. */
const OtherChat = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  machine: Schema.NullOr(Schema.String),
  environmentId: Schema.NullOr(Schema.String),
  working: Schema.optional(Schema.Boolean),
  ticket: Schema.NullOr(
    Schema.Struct({ id: Schema.String, title: Schema.String, state: Schema.String }),
  ),
});
const HomeRepo = Schema.Struct({
  app: Schema.String,
  /** #95: the GitHub repo ("owner/name"), which names its /repos/<name> address; older hubs leave it out. */
  repo: Schema.optional(Schema.NullOr(Schema.String)),
  now: Schema.NullOr(Schema.String),
  open: Schema.Number,
  inNow: Schema.Number,
  roster: Schema.Array(Agent),
  tickets: Schema.Array(Ticket),
  /** #48: open chats not set as an agent; older hubs leave it out. */
  otherChats: Schema.optional(Schema.Array(OtherChat)),
});
const Waiting = Schema.Struct({
  app: Schema.String,
  kind: Schema.String,
  type: Schema.optional(Schema.String),
  who: Schema.optional(Schema.NullOr(Schema.String)),
  what: Schema.optional(Schema.NullOr(Schema.String)),
});
const Home = Schema.Struct({ repos: Schema.Array(HomeRepo), waiting: Schema.Array(Waiting) });

const Lane = Schema.Literals(["now", "next", "later", "parked", "done"]);
const BacklogItem = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  title: Schema.String,
  kind: Schema.String,
  lane: Lane,
  source: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  agent: Schema.NullOr(Schema.String),
  count: Schema.Number,
  /** #15: the agent chat it waits on, handed over when that chat goes idle. */
  queuedFor: Schema.optional(
    Schema.NullOr(Schema.Struct({ threadId: Schema.String, at: Schema.String })),
  ),
  /** #15: the chat the hub handed it to, as Work Item #number. */
  handedTo: Schema.optional(
    Schema.NullOr(Schema.Struct({ threadId: Schema.String, number: Schema.Number })),
  ),
});
/** #32: a Support chat (a short-term fixer), with the day it started and its open ticket. */
const SupportChat = Schema.Struct({
  ...AgentChat.fields,
  since: Schema.optional(Schema.NullOr(Schema.String)),
  ticket: Schema.optional(Schema.NullOr(Schema.String)),
});
const RepoPage = Schema.Struct({
  app: Schema.String,
  vision: Schema.NullOr(Schema.String),
  goals: Schema.NullOr(Schema.String),
  nextStep: Schema.NullOr(Schema.String),
  repo: Schema.NullOr(Schema.String),
  machine: Schema.NullOr(Schema.String),
  objectives: Schema.Struct({
    now: Schema.Array(Schema.String),
    next: Schema.Array(Schema.String),
    later: Schema.Array(Schema.String),
  }),
  backlog: Schema.Struct({
    now: Schema.Array(BacklogItem),
    next: Schema.Array(BacklogItem),
    later: Schema.Array(BacklogItem),
    parked: Schema.Array(BacklogItem),
    done: Schema.Array(BacklogItem),
  }),
  roster: Schema.Array(Agent),
  tickets: Schema.Array(Ticket),
  /** #16; older hubs leave it out. */
  otherChats: Schema.optional(Schema.Array(OtherChat)),
  /** #32; older hubs leave it out. */
  support: Schema.optional(Schema.Array(SupportChat)),
});

export type OtherChat = typeof OtherChat.Type;
export type SupportChat = typeof SupportChat.Type;
/** A chat's type on its repo: one of the three agents, or Support (#32). */
export type ChatRoleType = AgentRole | "support";
export type AgentChat = typeof AgentChat.Type;
export type Agent = typeof Agent.Type;
export type AgentRole = Agent["role"];
export type RepoTicket = typeof Ticket.Type;

/** A repo page's ticket in the shape the shared ticket view takes, with its chat and machine. */
export const repoTicketView = (ticket: RepoTicket): Hotfix => ({
  id: ticket.id,
  app: ticket.app,
  title: ticket.title,
  who: ticket.who,
  state: ticket.state,
  waitingFor: ticket.waitingFor,
  at: ticket.updatedAt,
  branch: ticket.branch ?? null,
  link: ticket.link ?? null,
  steps: ticket.steps ?? [],
  messages: ticket.messages ?? [],
  summary: ticket.summary ?? null,
  agent: ticket.agent
    ? {
        threadId: ticket.agent,
        environmentId: ticket.agentChat?.environmentId ?? null,
        chat: ticket.agentChat?.title ?? null,
        machine: ticket.agentChat?.machine ?? null,
      }
    : null,
});
export type HomeRepo = typeof HomeRepo.Type;
export type BacklogLane = typeof Lane.Type;
export type BacklogItem = typeof BacklogItem.Type;
export type RepoPage = typeof RepoPage.Type;

export const LANES: ReadonlyArray<{ readonly id: BacklogLane; readonly label: string }> = [
  { id: "now", label: "Now" },
  { id: "next", label: "Next" },
  { id: "later", label: "Later" },
  { id: "parked", label: "Parked" },
  { id: "done", label: "Done" },
];

const EMPTY_HOME: typeof Home.Type = { repos: [], waiting: [] };
const decodeHome = Schema.decodeUnknownOption(Home);
const home = createHubResource(
  "/fleet/home",
  (body) => Option.getOrElse(decodeHome(body), () => EMPTY_HOME),
  EMPTY_HOME,
  20_000,
  { live: true },
);
export const useHubHome = home.useValue;
/** #95: whether the home list has loaded, so a `/repos/<name>` address can wait for it. */
export const useHubHomeStatus = home.useStatus;

const decodePage = Schema.decodeUnknownOption(RepoPage);
const pages = new Map<string, ReturnType<typeof createHubResource<RepoPage | null>>>();
const pageResource = (app: string) => {
  let resource = pages.get(app);
  if (!resource) {
    resource = createHubResource(
      `/fleet/projects/${encodeURIComponent(app)}`,
      (body) => Option.getOrNull(decodePage(body)),
      null,
      10_000,
      { live: true },
    );
    pages.set(app, resource);
  }
  return resource;
};
const decodeArchive = Schema.decodeUnknownOption(Schema.Struct({ tickets: Schema.Array(Ticket) }));
const archives = new Map<
  string,
  ReturnType<typeof createHubResource<ReadonlyArray<RepoTicket> | null>>
>();
/**
 * #17: every ticket of a repo, closed ones of any age included (the page carries a week's); null
 * until it loads. Read only while the ticket panel needs it.
 */
export const useTicketArchive = (app: string): ReadonlyArray<RepoTicket> | null => {
  let resource = archives.get(app);
  if (!resource) {
    resource = createHubResource(
      `/fleet/projects/${encodeURIComponent(app)}/tickets`,
      (body) => Option.getOrNull(Option.map(decodeArchive(body), (answer) => answer.tickets)),
      null,
      undefined,
      { live: true },
    );
    archives.set(app, resource);
  }
  return resource.useValue();
};

/** One repo's page; null until it loads (or off the hub). Refreshes every 10 s. */
export const useRepoPage = (app: string): RepoPage | null => pageResource(app).useValue();
export const refreshRepoPage = (app: string) => pageResource(app).refresh();

async function postHub(path: string, body: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(answer.error ?? `The hub answered ${response.status}`);
  return answer;
}

const backlogPath = (app: string, id?: string) =>
  `/fleet/projects/${encodeURIComponent(app)}/backlog${id ? `/${encodeURIComponent(id)}` : ""}`;

/**
 * Moves a backlog item to a lane, at its top or bottom (#8). Into Now, the hub gives it to the
 * Developer and queues it on its live chat (#15) unless `agent` or `queuedFor` say otherwise;
 * Undo passes both to put back what the row had.
 */
export const moveBacklogItem = (
  app: string,
  id: string,
  change: {
    readonly lane?: BacklogLane;
    readonly position?: "top" | "bottom";
    readonly agent?: AgentRole | null;
    readonly queuedFor?: string | null;
  },
) => postHub(backlogPath(app, id), change).then(() => refreshRepoPage(app));

/** #15: who has a Now item; the hub re-queues it on that agent's live chat (null: nobody). */
export const assignBacklogItem = (app: string, id: string, agent: AgentRole | null) =>
  postHub(backlogPath(app, id), { agent }).then(() => refreshRepoPage(app));

/** #15: queues an item on an agent chat for its downtime; null pulls it back. */
export const queueBacklogItem = (app: string, id: string, threadId: string | null) =>
  postHub(backlogPath(app, id), { queuedFor: threadId }).then(() => refreshRepoPage(app));

/** Puts a lane in this order (drag to reorder, and its Undo). */
export const orderLane = (app: string, lane: BacklogLane, ids: ReadonlyArray<string>) =>
  postHub(backlogPath(app), { lane, order: ids }).then(() => refreshRepoPage(app));

/** Adds an item to a repo's backlog (an idea from the phone unless said otherwise). */
export const addBacklog = (
  app: string,
  item: {
    readonly title: string;
    readonly kind?: string;
    readonly lane?: BacklogLane;
    readonly source?: string;
  },
) =>
  postHub(backlogPath(app), { kind: "idea", source: "Rigo (phone)", ...item }).then(() =>
    refreshRepoPage(app),
  );

/** Changes the repo page's one-line next step (#11, the desktop repo page's Edit). */
export const setNextStep = (app: string, nextStep: string) =>
  postHub(`/fleet/projects/${encodeURIComponent(app)}`, { nextStep }).then(() =>
    refreshRepoPage(app),
  );

/**
 * #16: makes a chat one of the repo's agents (frontend, developer, maintenance), or a plain chat
 * again with null. Every view of the repo follows through the hub's live events.
 */
export const setChatRole = (app: string, threadId: string, role: ChatRoleType | null) =>
  postHub(`/fleet/projects/${encodeURIComponent(app)}/agents/${encodeURIComponent(threadId)}`, {
    role,
  }).then(() => refreshRepoPage(app));

/** How a message to an agent lands (#8). */
export type Delivery = "next" | "now" | "backlog";

/**
 * Sends Rigo's words to an agent's chat: as a Work Item it's told about straight away ("next"
 * after what it's on, "now" interrupting), or onto the repo's backlog (nothing sent).
 */
export async function messageAgent(input: {
  readonly app: string;
  readonly threadId: string | null;
  readonly text: string;
  readonly delivery: Delivery;
  readonly images?: ReadonlyArray<string>;
  /** Steer's Later (#8 stage B): saved on the chat, not told; the daily pickup hands it over. */
  readonly later?: boolean;
}): Promise<void> {
  const title = shortTitle(input.text);
  if (input.delivery === "backlog" || input.threadId === null) {
    await addBacklog(input.app, { title, lane: "next" });
    return;
  }
  await changeWorkItems(input.threadId, {
    op: "create",
    type: "feature",
    title,
    details: input.text,
    images: input.images ?? [],
    ...(input.later ? {} : { tell: input.delivery }),
  });
}

/** A short title from what was said: its first sentence, cut to a line. */
export function shortTitle(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentence = /^(.+?[.?!])(\s|$)/.exec(clean)?.[1]?.replace(/[.?!]+$/, "") ?? clean;
  if (sentence.length <= 80) return sentence;
  const cut = sentence.slice(0, 80);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))}…`;
}

/**
 * The agent chat to message: the type's best live chat (running, on a machine reporting now, then
 * newest); null when none is live, so nothing is sent into an archived or quiet chat.
 */
export const agentChat = (agent: Agent, nowMs = Date.now()): AgentChat | null =>
  bestChat(agent.chats, nowMs);

export type AgentLook = "waiting" | "working" | "idle" | "none";
export const agentLook = (agent: Agent, nowMs = Date.now()): AgentLook => {
  const state = agentChat(agent, nowMs)?.state;
  return state === "waiting" || state === "working" || state === "idle" ? state : "none";
};

/** "Waiting on you", "On: alternates export", "Idle", "No live chat", "No chat set as this agent". */
export function agentLine(agent: Agent, nowMs = Date.now()): string {
  const chat = agentChat(agent, nowMs);
  // #48: the repo may well have chats; none of them is set as this agent yet.
  if (!chat) return agent.chats.length > 0 ? "No live chat" : "No chat set as this agent";
  const look = agentLook(agent, nowMs);
  if (look === "waiting") return "Waiting on you";
  if (chat.on) return `On: ${chat.on}`;
  return look === "working" ? "Working" : "Idle";
}

/** Which chat is the agent, in words ("'Precon: bids split' on igo-dell"); null with none live. */
export function agentWhere(agent: Agent, nowMs = Date.now()): string | null {
  const chat = agentChat(agent, nowMs);
  return chat ? chatWhere(chat) : null;
}

export interface WaitingChip {
  readonly label: string;
  readonly tone: "red" | "amber" | "purple";
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * What waits on Rigo in one repo, as chips for its card: raised needs by kind, questions to
 * answer, checks to test and tickets waiting on him. `total` sorts the cards.
 */
export function waitingFor(
  app: string,
  phone: PhoneNow,
  repo: Pick<HomeRepo, "tickets" | "roster"> | undefined,
): { readonly chips: ReadonlyArray<WaitingChip>; readonly total: number; readonly red: number } {
  const chips: WaitingChip[] = [];
  let total = 0;
  let red = 0;
  const add = (count: number, label: string, tone: WaitingChip["tone"]) => {
    if (count === 0) return;
    chips.push({ label, tone });
    total += count;
    if (tone === "red") red += count;
  };
  const needs = phone.needs.filter((need) => need.app === app);
  const deploys = needs.filter((need) => need.deploy !== undefined).length;
  const approvals = needs.filter((need) => need.deploy === undefined && need.kind === "approval");
  const stuck = needs.filter(
    (need) =>
      need.deploy === undefined &&
      need.deployed === undefined &&
      (need.kind === "stuck" || need.kind === "issue"),
  ).length;
  add(deploys, plural(deploys, "failed deploy"), "red");
  add(approvals.length, plural(approvals.length, "approval"), "red");
  add(stuck, `${stuck} stuck`, "red");
  const questions =
    phone.asks.filter((ask) => ask.app === app).length +
    needs.filter(
      (need) => need.deploy === undefined && need.kind === "question" && need.where === "computer",
    ).length;
  add(questions, plural(questions, "question"), "purple");
  const checks = phone.toTest
    .filter((row) => row.app === app)
    .reduce((sum, row) => sum + row.toTest, 0);
  add(checks, plural(checks, "check to test", "checks to test"), "amber");
  const tickets = (repo?.tickets ?? []).filter((ticket) => ticket.state === "you");
  for (const ticket of tickets)
    add(
      1,
      ticket.who ? `1 ticket: ${ticket.who}` : "1 ticket",
      ticket.type === "hotfix" ? "red" : "amber",
    );
  const agentsWaiting = (repo?.roster ?? []).filter(
    (agent) => agentLook(agent) === "waiting",
  ).length;
  add(agentsWaiting, `${plural(agentsWaiting, "agent")} waiting`, "amber");
  return { chips, total, red };
}

/** Repo cards in the order the phone shows them: red first, then most waiting, then by name. */
export function sortRepos<T extends { readonly app: string }>(
  repos: ReadonlyArray<T>,
  waiting: (repo: T) => { readonly total: number; readonly red: number },
): ReadonlyArray<T> {
  return repos.toSorted((a, b) => {
    const wa = waiting(a);
    const wb = waiting(b);
    return wb.red - wa.red || wb.total - wa.total || a.app.localeCompare(b.app);
  });
}

/** A lane with one item moved from `from` to `to` (drag to reorder). */
export function moved<T>(list: ReadonlyArray<T>, from: number, to: number): ReadonlyArray<T> {
  if (from === to || from < 0 || from >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item as T);
  return next;
}

/** The T3 link that starts an agent of this type on the repo (same words as the hub's page). */
export function startAgentLink(page: Pick<RepoPage, "app" | "repo">, agent: Agent): string | null {
  if (!page.repo) return null;
  const desk = "node ~/.claude/skills/dev-desk/desk.mjs";
  const ask = {
    frontend: "I'll lead you live on the UI",
    developer: "take ready items from Now and Next and test them",
    maintenance: "keep the repo healthy: errors, dependencies, checks",
  }[agent.role];
  const name = agent.name.toLowerCase().replace(" agent", "");
  const prompt = `You're the ${name} agent for ${page.app}: ${ask}. First run \`${desk} role ${agent.role} --app "${page.app}"\` and \`${desk} page show\`${agent.role === "frontend" ? ", then set up your workspace (dev-desk: chat, board, app) and" : ", then"} tell me in two lines where things stand.`;
  return `/new?repo=${encodeURIComponent(page.repo)}&prompt=${encodeURIComponent(prompt)}`;
}

/** #17: the ticket a backlog row came from, when its source reads "Ticket <id>". */
export function ticketInSource(source: string | null): string | null {
  return source ? (/\bTicket ([0-9a-f]{8})\b/.exec(source)?.[1] ?? null) : null;
}

/** #17: the ticket an older repo-page link names ("/fleet/project?app=X#ticket-<id>"), or null. */
export function ticketFromPath(path: string | undefined): string | null {
  return path?.startsWith("/fleet/project?")
    ? (/#ticket-([\w-]{1,40})$/.exec(path)?.[1] ?? null)
    : null;
}

/** The repo page app from a hub path ("/fleet/project?app=Precon#ticket-x"), or null. */
export function appFromPath(path: string | undefined): string | null {
  if (!path?.startsWith("/fleet/project?")) return null;
  const query = path.slice("/fleet/project?".length).split("#")[0] ?? "";
  return new URLSearchParams(query).get("app");
}
