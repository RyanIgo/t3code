import type { Hotfix, Need, NeedType, ToTestRow } from "../needs/needsData";

/**
 * Fleet fork: the phone's Needs you, grouped by chat and then by work item. Entries keep the
 * hub's order (type first, the repo's developer and maintenance chats first within a type), with
 * hot fix tickets on top of Blocking; a chat sits where its first entry does.
 */

/** A chat that waits on Rigo in T3 itself (an approval or a question), not on the hub. */
export interface WaitingChat {
  readonly key: string;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly title: string;
  readonly reason: "approval" | "question";
  readonly app: string | null;
  readonly at: string;
}

export type CardSource =
  | { readonly kind: "need"; readonly need: Need }
  | { readonly kind: "hotfix"; readonly ticket: Hotfix }
  | { readonly kind: "chat"; readonly chat: WaitingChat }
  | { readonly kind: "test"; readonly test: ToTestRow };

export interface NeedCard {
  readonly key: string;
  readonly type: NeedType;
  /** A dev or maintenance ticket: on top within its type, with a Ticket tag. */
  readonly ticket: boolean;
  readonly chatKey: string;
  readonly chatName: string;
  readonly app: string | null;
  readonly threadId: string | null;
  readonly environmentId: string | null;
  readonly item: { readonly number: number; readonly title: string } | null;
  readonly source: CardSource;
  readonly at: string;
}

export interface ItemGroup {
  readonly key: string;
  readonly item: { readonly number: number; readonly title: string } | null;
  readonly cards: ReadonlyArray<NeedCard>;
}

export interface ChatGroup {
  readonly key: string;
  readonly name: string;
  readonly app: string | null;
  readonly threadId: string | null;
  readonly environmentId: string | null;
  readonly count: number;
  readonly items: ReadonlyArray<ItemGroup>;
}

export const NEED_TYPES: ReadonlyArray<NeedType> = [
  "blocking",
  "question",
  "pre-release",
  "post-release",
];

/** A chat's name, or its repo's while the chat has none yet. */
export function chatName(chat: string | null | undefined, app: string | null | undefined): string {
  const named = chat?.trim();
  if (named) return named;
  const repo = app?.trim();
  return repo ? `${repo} (chat not named yet)` : "A chat";
}

const needCard = (need: Need): NeedCard => ({
  key: `need:${need.id}`,
  type: need.type ?? (need.urgent ? "blocking" : "question"),
  ticket: false,
  chatKey: need.threadId,
  chatName: chatName(need.chat, need.app),
  app: need.app,
  threadId: need.threadId,
  environmentId: need.environmentId,
  item: need.item ? { number: need.item.number, title: need.item.title } : null,
  source: { kind: "need", need },
  at: need.at,
});

const ticketCard = (ticket: Hotfix): NeedCard => ({
  key: `ticket:${ticket.app}:${ticket.id}`,
  type: "blocking",
  ticket: true,
  chatKey: ticket.agent?.threadId ?? `ticket:${ticket.app}:${ticket.id}`,
  chatName: ticket.agent?.chat?.trim() || `${ticket.app} ticket`,
  app: ticket.app,
  threadId: ticket.agent?.threadId ?? null,
  environmentId: ticket.agent?.environmentId ?? null,
  item: null,
  source: { kind: "hotfix", ticket },
  at: ticket.at,
});

const chatCard = (chat: WaitingChat): NeedCard => ({
  key: `chat:${chat.key}`,
  type: chat.reason === "approval" ? "blocking" : "question",
  ticket: false,
  chatKey: chat.threadId,
  chatName: chat.title,
  app: chat.app,
  threadId: chat.threadId,
  environmentId: chat.environmentId,
  item: null,
  source: { kind: "chat", chat },
  at: chat.at,
});

/** Checks waiting on Rigo's test before a release: pre-release. */
const testCard = (test: ToTestRow): NeedCard => ({
  key: `test:${test.id}`,
  type: "pre-release",
  ticket: false,
  chatKey: test.threadId,
  chatName: chatName(test.chat, test.app),
  app: test.app,
  threadId: test.threadId,
  environmentId: test.environmentId,
  item: { number: test.item.number, title: test.item.title },
  source: { kind: "test", test },
  at: "",
});

/** Every entry as a card, in the list's order. `needs` come in the hub's order. */
export function needCards(
  needs: ReadonlyArray<Need>,
  tickets: ReadonlyArray<Hotfix>,
  chats: ReadonlyArray<WaitingChat>,
  tests: ReadonlyArray<ToTestRow> = [],
): NeedCard[] {
  const cards = [
    ...tickets.map(ticketCard),
    ...needs.map(needCard),
    ...chats.map(chatCard),
    ...tests.map(testCard),
  ];
  const rank = (card: NeedCard) => NEED_TYPES.indexOf(card.type);
  // Stable: within a type, tickets first, then the hub's order.
  return cards.toSorted((a, b) => rank(a) - rank(b) || Number(b.ticket) - Number(a.ticket));
}

export interface NeedsFilter {
  readonly chat: string | null;
  readonly type: NeedType | null;
}

export const filterCards = (cards: ReadonlyArray<NeedCard>, filter: NeedsFilter) =>
  cards.filter(
    (card) =>
      (filter.chat === null || card.chatKey === filter.chat) &&
      (filter.type === null || card.type === filter.type),
  );

/** Cards by chat, then by work item (no item last within its chat), each where it first shows. */
export function groupCards(cards: ReadonlyArray<NeedCard>): ChatGroup[] {
  const chats = new Map<string, { first: NeedCard; items: Map<string, NeedCard[]> }>();
  for (const card of cards) {
    const chat = chats.get(card.chatKey) ?? { first: card, items: new Map() };
    chats.set(card.chatKey, chat);
    const itemKey = card.item ? `#${card.item.number}` : "none";
    chat.items.set(itemKey, [...(chat.items.get(itemKey) ?? []), card]);
  }
  return [...chats.entries()].map(([key, chat]) => {
    const items = [...chat.items.entries()].map(([itemKey, itemCards]) => ({
      key: `${key}:${itemKey}`,
      item: itemCards[0]!.item,
      cards: itemCards,
    }));
    return {
      key,
      name: chat.first.chatName,
      app: chat.first.app,
      threadId: chat.first.threadId,
      environmentId: chat.first.environmentId,
      count: items.reduce((sum, item) => sum + item.cards.length, 0),
      items: [
        ...items.filter((group) => group.item !== null),
        ...items.filter((group) => group.item === null),
      ],
    };
  });
}

/** The chats for the one-chat filter, in list order, each with how many entries it has. */
export function chatChoices(cards: ReadonlyArray<NeedCard>) {
  return groupCards(cards).map((chat) => ({ key: chat.key, name: chat.name, count: chat.count }));
}

const REC_MARK = /\s*\((?:rec|recommended)[^)]*\)\s*$/i;

/** An option without the agent's "(rec)" mark, and whether it is the recommended one. */
export function optionView(
  option: string,
  rec: string | undefined,
): { readonly label: string; readonly recommended: boolean } {
  const label = option.replace(REC_MARK, "").trim() || option;
  const norm = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const marked = REC_MARK.test(option);
  const named = rec !== undefined && norm(rec) !== "" && norm(label) === norm(rec);
  return { label, recommended: marked || named };
}

/** "1 hour", "3 hours", "Tomorrow 8 am": the Later choices, 1 hour first (the one-tap default). */
export function laterTimes(
  now: Date,
): ReadonlyArray<{ readonly label: string; readonly until: Date }> {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  return [
    { label: "1 hour", until: new Date(now.getTime() + 60 * 60_000) },
    { label: "3 hours", until: new Date(now.getTime() + 3 * 60 * 60_000) },
    { label: "Tomorrow 8 am", until: tomorrow },
  ];
}

/** "back 3:40 pm", "back tomorrow 8:00 am", or "back Wed 8:00 am". */
export function backAt(until: string, now: Date): string {
  const at = new Date(until);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (at.toDateString() === now.toDateString()) return `back ${time}`;
  if (at.toDateString() === tomorrow.toDateString()) return `back tomorrow ${time}`;
  return `back ${at.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/**
 * An ask's text as the card shows it: the decision, then its why and recommendation (the
 * entry's own fields first, else the "Why:" and "Recommended:" lines an agent wrote into the
 * text). An "If no answer:" default is dropped: cards carry no default actions or deadlines.
 */
export function splitAsk(
  text: string,
  fields: { readonly why?: string | undefined; readonly rec?: string | undefined } = {},
): { readonly what: string; readonly why: string | null; readonly rec: string | null } {
  const what: string[] = [];
  let why: string | null = null;
  let rec: string | null = null;
  for (const line of text.split("\n")) {
    const labelled = /^\s*(why|recommended|rec|if no answer)\s*:\s*(.*)$/i.exec(line);
    if (!labelled) {
      what.push(line);
      continue;
    }
    const label = labelled[1]!.toLowerCase();
    const value = labelled[2]!.trim();
    if (label === "why") why ??= value || null;
    else if (label === "recommended" || label === "rec") rec ??= value || null;
  }
  return {
    what: what.join("\n").trim() || text.trim(),
    why: fields.why?.trim() || why,
    rec: fields.rec?.trim() || rec,
  };
}
