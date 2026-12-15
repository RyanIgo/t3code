import type { HomeChat, ItemsHomeView } from "../home/itemsHomeData";
import { agentChat, type HomeRepo } from "../phoneRepos/phoneReposData";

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

export interface PanelCard {
  readonly key: string;
  readonly kind: "agent" | "chat" | "ticket";
  readonly title: string;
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
}

const NO_STAGES: PanelStages = { building: 0, test: 0, release: 0, added: 0 };

const stagesOf = (chat: HomeChat | undefined): PanelStages =>
  chat
    ? {
        building: chat.counts.agent,
        test: chat.counts.test,
        release: chat.counts.toDeploy,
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
    count: needs.length,
  };
}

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
): ReadonlyArray<PanelCard> {
  const chats = homeChatsById(itemsHome);
  const shown = new Set<string>();
  const cards: PanelCard[] = [];

  for (const agent of repo.roster) {
    const chat = agentChat(agent, nowMs);
    const items = chat ? chats.get(chat.threadId) : undefined;
    const asked = itemQuestions(items);
    const ask = chat?.ask ?? null;
    const question: PanelQuestion | null = ask
      ? { text: ask, number: null, urgent: false }
      : asked.first;
    if (chat) shown.add(chat.threadId);
    cards.push({
      key: `agent:${agent.role}`,
      kind: "agent",
      title: agent.name,
      threadId: chat?.threadId ?? null,
      environmentId: chat?.environmentId ?? null,
      state: chat ? stateOf(chat.state, question !== null) : "none",
      lastAt: latest(chat?.seenAt, items?.lastAt),
      question,
      moreQuestions: Math.max(0, asked.count - (ask ? 0 : 1)),
      on: chat?.on ?? null,
      stages: stagesOf(items),
      running: chat?.running === true,
    });
  }

  const open = repo.tickets.filter((ticket) => ticket.state !== "closed");
  const ticketChats = new Set(open.flatMap((ticket) => (ticket.agent ? [ticket.agent] : [])));

  // A chat counts here when the summary files it under this repo, or the hub lists it as one of
  // the repo's chats (a chat with no repo set yet still belongs to the repo it works in).
  const listed = new Set((repo.otherChats ?? []).map((other) => other.threadId));
  const repoChats = [...chats.values()].filter(
    (chat) => chat.app === repo.app || listed.has(chat.threadId),
  );
  const others = repoChats
    .filter((chat) => !shown.has(chat.threadId) && !ticketChats.has(chat.threadId))
    .filter(
      (chat) =>
        chat.counts.needsYou + chat.counts.agent + chat.counts.test + chat.counts.toDeploy > 0,
    )
    .toSorted(
      (a, b) =>
        b.counts.needsYou - a.counts.needsYou || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""),
    );
  for (const chat of others) {
    shown.add(chat.threadId);
    const asked = itemQuestions(chat);
    const working = repo.otherChats?.find((other) => other.threadId === chat.threadId)?.working;
    cards.push({
      key: `chat:${chat.threadId}`,
      kind: "chat",
      title: chat.chat ?? "A chat",
      threadId: chat.threadId,
      environmentId: chat.environmentId,
      state: asked.first ? "you" : working ? "working" : "idle",
      lastAt: chat.lastAt,
      question: asked.first,
      moreQuestions: Math.max(0, asked.count - 1),
      on: null,
      stages: stagesOf(chat),
      running: working === true,
    });
  }

  for (const ticket of open) {
    const items = ticket.agent ? chats.get(ticket.agent) : undefined;
    const asked = itemQuestions(items);
    const onYou = ticket.state === "you";
    const question: PanelQuestion | null =
      onYou && ticket.waitingFor
        ? { text: ticket.waitingFor, number: null, urgent: false }
        : asked.first;
    cards.push({
      key: `ticket:${ticket.id}`,
      kind: "ticket",
      title: `${ticket.id} · ${ticket.title}`,
      threadId: ticket.agent,
      environmentId: ticket.agentChat?.environmentId ?? null,
      state: question || onYou ? "you" : ticket.state === "working" ? "working" : "idle",
      lastAt: latest(ticket.updatedAt, items?.lastAt),
      question,
      moreQuestions: Math.max(0, asked.count - (question === asked.first ? 1 : 0)),
      on: null,
      stages: stagesOf(items),
      running: false,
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

/** The repo to show: the remembered one while it still exists, else the first listed. */
export function pickRepo(repos: ReadonlyArray<HomeRepo>, remembered: string | null): string | null {
  if (remembered && repos.some((repo) => repo.app === remembered)) return remembered;
  return repos[0]?.app ?? null;
}
