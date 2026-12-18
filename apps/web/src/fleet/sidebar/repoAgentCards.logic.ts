import type {
  CrewMember,
  HomeChat,
  ItemTitle,
  ItemsHomeView,
  NextLine,
} from "../home/itemsHomeData";
import { type Agent, agentChat, type HomeRepo } from "../phoneRepos/phoneReposData";
import { asksIn, groupPart, type ListGroup, type ListRepo } from "../needs/oneList.logic";
import { appForName } from "../repoAddress";
import { releaseCount } from "../workItems/liveState";
import { newestTime } from "../chatTimes";

/**
 * Fleet fork: the side panel's agent cards for one repo, built from what the panel already reads
 * (the hub's home, with each repo's agents and tickets, and the Work Items summary for every
 * chat). Pure, so the rules are tested; nothing here reads the hub.
 */

export type PanelCardState = "you" | "working" | "idle" | "none";

export interface PanelQuestion {
  readonly text: string;
  /** The Work Item it is on; null opens the chat (an ask in the chat, or Agent asks). */
  readonly number: number | null;
  readonly urgent: boolean;
}

export interface PanelStages {
  /** With the agent (planned, building, waiting on a helper). */
  readonly building: number;
  /** In test, Rigo's move. */
  readonly test: number;
  /** Passed and waiting for a release. */
  readonly release: number;
  readonly added: number;
}

/** A repo agent's letter: F front-end developer, D developer, M maintenance. */
export type AgentLetter = "F" | "D" | "M";

const LETTER: Record<Agent["role"], AgentLetter> = {
  frontend: "F",
  developer: "D",
  maintenance: "M",
};

/** A repo agent card's own parts: which agent, its letter, and the title of what it's on. */
export interface PanelAgent {
  readonly role: Agent["role"];
  readonly letter: AgentLetter;
  readonly name: string;
  /** What it is working on, set by Rigo or a worker; null shows the agent's name. */
  readonly title: { readonly text: string; readonly by: string; readonly at: string } | null;
}

/** The line a repo agent card leads with: its title when one is set, else the agent's name. */
export const agentHeading = (agent: PanelAgent): string => agent.title?.text.trim() || agent.name;

/** Who set an agent's title, in words: Rigo, the agent's own chat, or a worker of it. */
export function titleSetter(agent: PanelAgent, threadId: string | null): string | null {
  if (!agent.title) return null;
  if (agent.title.by === "rigo") return "Rigo";
  return agent.title.by === threadId ? "the agent" : "a worker";
}

export interface PanelCard {
  readonly key: string;
  readonly kind: "agent" | "chat" | "ticket";
  readonly title: string;
  /** A repo agent's letter and title; null on chat and ticket cards. */
  readonly agent: PanelAgent | null;
  /** The chat it opens; null when the agent has no live chat. */
  readonly threadId: string | null;
  readonly environmentId: string | null;
  readonly state: PanelCardState;
  readonly lastAt: string | null;
  /** The first thing waiting on Rigo. */
  readonly question: PanelQuestion | null;
  /** More waiting on Rigo after the first. */
  readonly moreQuestions: number;
  /** What it reports it's on now. */
  readonly on: string | null;
  readonly stages: PanelStages;
  /** Its machine reports a run going. */
  readonly running: boolean;
  /** Who works for it (helpers, release helper, auditor, background tasks), working first. */
  readonly crew: ReadonlyArray<CrewMember>;
  /** More of them than the hub lists. */
  readonly moreCrew: number;
  /** Questions for Rigo from its helper chats (chats with no repo set that work for it). */
  readonly helperAsks: number;
  /** The Work Items being built, and those in test, by title (a few of each). */
  readonly inWork: ReadonlyArray<ItemTitle>;
  readonly inTest: ReadonlyArray<ItemTitle>;
  /** Its part of the one waiting-on-you list (with that list on); null when nothing waits. */
  readonly waiting: ListGroup | null;
}

const NO_TITLES: ReadonlyArray<ItemTitle> = [];
const NO_CREW: ReadonlyArray<CrewMember> = [];

/** The hub's crew fields for one chat's card. */
function crewOf(
  chat: HomeChat | undefined,
  asksByParent: ReadonlyMap<string, number>,
): Pick<PanelCard, "crew" | "moreCrew" | "helperAsks" | "inWork" | "inTest"> {
  return {
    crew: chat?.crew ?? NO_CREW,
    moreCrew: chat?.moreCrew ?? 0,
    helperAsks: chat ? (asksByParent.get(chat.threadId) ?? 0) : 0,
    inWork: chat?.inWork ?? NO_TITLES,
    inTest: chat?.inTest ?? NO_TITLES,
  };
}

const NO_STAGES: PanelStages = { building: 0, test: 0, release: 0, added: 0 };

/** A chat's title, else the Work Item it is about (the hub sends it when no machine has it). */
const chatName = (chat: HomeChat): string =>
  chat.chat ?? (chat.about ? `#${chat.about.number} ${chat.about.title}` : "A chat");

const stagesOf = (chat: HomeChat | undefined): PanelStages =>
  chat
    ? {
        building: chat.counts.agent,
        test: chat.counts.test,
        release: releaseCount(chat.counts),
        added: chat.counts.added,
      }
    : NO_STAGES;

const latest = (...times: ReadonlyArray<string | null | undefined>): string | null => {
  let best: string | null = null;
  for (const at of times) if (at && (best === null || at > best)) best = at;
  return best;
};

/** What the Work Items summary says waits on Rigo, as the card's question line. */
function itemQuestions(chat: HomeChat | undefined): {
  readonly first: PanelQuestion | null;
  readonly count: number;
} {
  const needs = chat?.needsYou ?? [];
  const top = needs[0];
  if (!top) return { first: null, count: 0 };
  return {
    first: {
      text:
        top.number === 0 ? `${top.title} · ${top.why}` : `#${top.number} ${top.title} · ${top.why}`,
      number: top.number === 0 ? null : top.number,
      urgent: top.urgent,
    },
    // a row counts its questions (Agent asks can hold several), not 1.
    count: needs.reduce((sum, need) => sum + (need.questions ?? 1), 0),
  };
}

/** The card's question from its part of the one list: its first entry that isn't a test. */
function listQuestion(part: ListGroup | null): {
  readonly first: PanelQuestion | null;
  readonly count: number;
} {
  const top = part?.entries.find((entry) => entry.word !== "test" && entry.need);
  if (!part || !top?.need) return { first: null, count: 0 };
  const number = top.need.item?.number ?? 0;
  return {
    first: { text: top.text, number: number === 0 ? null : number, urgent: top.need.urgent },
    count: asksIn(part),
  };
}

/** With the one list, only its entries put a card on Rigo; a chat saying it waits doesn't. */
const listStateOf = (reported: string | null | undefined, asks: number): PanelCardState => {
  if (asks > 0) return "you";
  if (reported === "working") return "working";
  if (reported === null || reported === undefined) return "none";
  return "idle";
};

const stateOf = (reported: string | null | undefined, needsYou: boolean): PanelCardState => {
  if (needsYou || reported === "waiting" || reported === "you") return "you";
  if (reported === "working") return "working";
  if (reported === null || reported === undefined) return "none";
  return "idle";
};

/** Every chat in the Work Items summary, by thread id. */
function homeChatsById(itemsHome: ItemsHomeView | null): ReadonlyMap<string, HomeChat> {
  const map = new Map<string, HomeChat>();
  for (const repo of itemsHome?.repos ?? [])
    for (const chat of repo.chats) map.set(chat.threadId, chat);
  return map;
}

/**
 * The repo's cards: its three agents (in roster order), then its other chats that have Work Items
 * (dev threads, helpers' parents), then its open tickets. A card with something for Rigo says so.
 */
export function repoAgentCards(
  repo: HomeRepo,
  itemsHome: ItemsHomeView | null,
  nowMs: number,
  /** The repo's part of the one waiting-on-you list; with it, only that list counts. */
  list: ListRepo | null = null,
): ReadonlyArray<PanelCard> {
  const chats = homeChatsById(itemsHome);
  const partOf = (key: string) => (list ? groupPart(list, key) : null);
  // A helper chat with no repo set shows on the card of the dev thread it works for.
  // With the one list, a helper's asks are already in its dev thread's part of it.
  const asksByParent = new Map<string, number>();
  for (const chat of list ? [] : chats.values())
    if (chat.parent && chat.counts.needsYou > 0)
      asksByParent.set(chat.parent, (asksByParent.get(chat.parent) ?? 0) + chat.counts.needsYou);
  const shown = new Set<string>();
  const cards: PanelCard[] = [];

  for (const agent of repo.roster) {
    const chat = agentChat(agent, nowMs);
    const items = chat ? chats.get(chat.threadId) : undefined;
    const key = `agent:${agent.role}`;
    const waiting = partOf(key);
    const asked = list ? listQuestion(waiting) : itemQuestions(items);
    const ask = list ? null : (chat?.ask ?? null);
    const question: PanelQuestion | null = ask
      ? { text: ask, number: null, urgent: false }
      : asked.first;
    if (chat) shown.add(chat.threadId);
    cards.push({
      key,
      kind: "agent",
      title: agent.name,
      agent: {
        role: agent.role,
        letter: LETTER[agent.role],
        name: agent.name,
        title: agent.title ?? null,
      },
      threadId: chat?.threadId ?? null,
      environmentId: chat?.environmentId ?? null,
      state: list
        ? listStateOf(chat?.state, asked.count)
        : chat
          ? stateOf(chat.state, question !== null)
          : "none",
      lastAt: newestTime(chat?.activeAt, items?.activeAt, items?.lastAt),
      question,
      moreQuestions: Math.max(0, asked.count - (ask ? 0 : 1)),
      waiting,
      on: chat?.on ?? null,
      stages: stagesOf(items),
      running: chat?.running === true,
      ...crewOf(items, asksByParent),
    });
  }

  const open = repo.tickets.filter((ticket) => ticket.state !== "closed");
  const ticketChats = new Set(open.flatMap((ticket) => (ticket.agent ? [ticket.agent] : [])));

  // A chat counts here when the summary files it under this repo, or the hub lists it as one of
  // the repo's chats (a chat with no repo set yet still belongs to the repo it works in).
  const listed = new Set((repo.otherChats ?? []).map((other) => other.threadId));
  const repoChats = [...chats.values()].filter(
    (chat) => (chat.app === repo.app || listed.has(chat.threadId)) && !chat.parent,
  );
  const others = repoChats
    .filter((chat) => !shown.has(chat.threadId) && !ticketChats.has(chat.threadId))
    .filter(
      (chat) =>
        partOf(`chat:${chat.threadId}`) !== null ||
        chat.counts.needsYou + chat.counts.agent + chat.counts.test + releaseCount(chat.counts) > 0,
    )
    .toSorted(
      (a, b) =>
        b.counts.needsYou - a.counts.needsYou || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""),
    );
  for (const chat of others) {
    shown.add(chat.threadId);
    const key = `chat:${chat.threadId}`;
    const waiting = partOf(key);
    const asked = list ? listQuestion(waiting) : itemQuestions(chat);
    const working = repo.otherChats?.find((other) => other.threadId === chat.threadId)?.working;
    cards.push({
      key,
      kind: "chat",
      agent: null,
      title: chatName(chat),
      threadId: chat.threadId,
      environmentId: chat.environmentId,
      state: asked.first ? "you" : working ? "working" : "idle",
      lastAt: newestTime(chat.activeAt, chat.lastAt),
      question: asked.first,
      moreQuestions: Math.max(0, asked.count - 1),
      waiting,
      on: null,
      stages: stagesOf(chat),
      running: working === true,
      ...crewOf(chat, asksByParent),
    });
  }

  // A chat with entries on the list that the summary doesn't file here still gets its card.
  for (const group of list?.groups ?? []) {
    if (group.kind !== "chat" || shown.has(group.threadId) || ticketChats.has(group.threadId))
      continue;
    shown.add(group.threadId);
    const asked = listQuestion(group);
    cards.push({
      key: group.key,
      kind: "chat",
      agent: null,
      title: group.label,
      threadId: group.threadId,
      environmentId: group.entries.find((entry) => entry.need)?.need?.environmentId ?? null,
      state: asked.count > 0 ? "you" : "idle",
      lastAt: latest(...group.entries.map((entry) => entry.at)),
      question: asked.first,
      moreQuestions: Math.max(0, asked.count - 1),
      on: null,
      stages: NO_STAGES,
      running: false,
      ...crewOf(undefined, asksByParent),
      waiting: group,
    });
  }

  for (const ticket of open) {
    const items = ticket.agent ? chats.get(ticket.agent) : undefined;
    const key = `ticket:${ticket.id}`;
    const waiting = partOf(key);
    const asked = list ? listQuestion(waiting) : itemQuestions(items);
    // With the one list, a ticket is on Rigo only through its entries (the hub's to count).
    const onYou = !list && ticket.state === "you";
    const question: PanelQuestion | null =
      onYou && ticket.waitingFor
        ? { text: ticket.waitingFor, number: null, urgent: false }
        : asked.first;
    cards.push({
      key,
      waiting,
      kind: "ticket",
      agent: null,
      // The ticket number means nothing at a glance (Rigo, 15 Dec): the title alone.
      title: ticket.title,
      threadId: ticket.agent,
      environmentId: ticket.agentChat?.environmentId ?? null,
      state: question || onYou ? "you" : ticket.state === "working" ? "working" : "idle",
      lastAt: newestTime(
        ticket.updatedAt,
        ticket.agentChat?.activeAt,
        items?.activeAt,
        items?.lastAt,
      ),
      question,
      moreQuestions: Math.max(0, asked.count - (question === asked.first ? 1 : 0)),
      on: null,
      stages: stagesOf(items),
      running: false,
      ...crewOf(items, asksByParent),
    });
  }
  return cards;
}

/** The card's stage line: "3 building · 1 to test · 2 to release"; null with nothing open. */
export function stagesLine(stages: PanelStages): string | null {
  const parts = [
    stages.building > 0 ? `${stages.building} building` : null,
    stages.test > 0 ? `${stages.test} to test` : null,
    stages.release > 0 ? `${stages.release} to release` : null,
    stages.added > 0 ? `${stages.added} new` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** The picker's "All repos" (the list the view had before). */
export const ALL_REPOS = "*";

/**
 * The picker's choice. On a repo page (/repos/<name>) it is that page's repo, unless Rigo picked
 * another while on this page (`pickedHere`); elsewhere the remembered one while it still exists,
 * else the first listed. Returns an app, ALL_REPOS, or null with no repos.
 */
export function pickRepo(
  repos: ReadonlyArray<HomeRepo>,
  remembered: string | null,
  where: { readonly pathname?: string; readonly pickedHere?: string | null } = {},
): string | null {
  const exists = (app: string | null | undefined): app is string =>
    Boolean(app) && (app === ALL_REPOS || repos.some((repo) => repo.app === app));
  if (exists(where.pickedHere)) return where.pickedHere;
  const page = pageRepo(repos, where.pathname);
  if (page) return page;
  if (exists(remembered)) return remembered;
  return repos[0]?.app ?? null;
}

/** The repos before and after `app`, going round at the ends; from "All repos", the last and first. */
export function repoSteps(
  repos: ReadonlyArray<Pick<HomeRepo, "app">>,
  app: string | null,
): { readonly previous: string; readonly next: string } | null {
  if (repos.length < 2) return null;
  const at = repos.findIndex((repo) => repo.app === app);
  const previous = repos.at(at <= 0 ? -1 : at - 1)!;
  const next = repos[(at + 1) % repos.length]!;
  return { previous: previous.app, next: next.app };
}

/** The repo whose page `pathname` is (/repos/<name>, its items and tickets too); null elsewhere. */
function pageRepo(repos: ReadonlyArray<HomeRepo>, pathname: string | undefined): string | null {
  const name = /^\/repos\/([^/?#]+)/.exec(pathname ?? "")?.[1];
  if (!name) return null;
  try {
    return appForName(repos, decodeURIComponent(name));
  } catch {
    return null;
  }
}

const KIND_WORD: Record<string, string> = {
  helper: "Helper",
  release: "Release helper",
  auditor: "Auditor",
  task: "Background task",
};

const KIND_SHORT: Record<string, string> = {
  helper: "Helper",
  release: "Release",
  auditor: "Audit",
  task: "Task",
};

/** "Helper", "Release helper", "Auditor", "Background task"; `short` for a narrow row. */
export const crewKind = (kind: string, short = false): string =>
  (short ? KIND_SHORT[kind] : KIND_WORD[kind]) ?? "Helper";

/** The card's Helpers line: "2 working · 1 waiting · 1 done"; null with nobody. */
export function crewLine(card: Pick<PanelCard, "crew" | "moreCrew" | "helperAsks">): string | null {
  const count = (state: string) => card.crew.filter((member) => member.state === state).length;
  const parts = [
    count("working") > 0 ? `${count("working")} working` : null,
    count("waiting") > 0 ? `${count("waiting")} waiting` : null,
    count("done") > 0 ? `${count("done")} done` : null,
    card.moreCrew > 0 ? `+${card.moreCrew} more` : null,
    card.helperAsks > 0 ? `${card.helperAsks} asking you` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** One helper as a line: what it's on, else its chat's title. */
export function crewText(member: CrewMember): string {
  const on = member.item !== undefined && member.on ? `#${member.item} ${member.on}` : member.on;
  return on ?? member.title ?? crewKind(member.kind);
}

/** "#3 Bid grid · #4 Export"; null with none. */
export const titlesLine = (titles: ReadonlyArray<ItemTitle>): string | null =>
  titles.length > 0 ? titles.map((entry) => `#${entry.number} ${entry.title}`).join(" · ") : null;

/** The chat's Next line as its own row: whose move it is (a short label), then what. */
export interface NextLineView {
  readonly label: "Your move" | "Agent's move" | "Nothing waiting";
  /** Rigo's move: shown in the accent used for what waits on him. */
  readonly yours: boolean;
  readonly text: string;
}

const NEXT_LABEL: Record<string, NextLineView["label"]> = {
  you: "Your move",
  me: "Agent's move",
};

/** The chat's last Next line, or null when it has none. */
export function nextLineView(
  itemsHome: ItemsHomeView | null,
  threadId: string | null,
): NextLineView | null {
  const line: NextLine | undefined = threadId ? itemsHome?.next?.[threadId] : undefined;
  const text = line?.text.trim();
  if (!line || !text) return null;
  return { label: NEXT_LABEL[line.kind] ?? "Nothing waiting", yours: line.kind === "you", text };
}
