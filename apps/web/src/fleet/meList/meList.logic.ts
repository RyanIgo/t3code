import type { Ask, Hotfix, Need, ReviewRow, ToTestRow } from "../needs/needsData";
import { type NeedWord, needWord } from "../needs/oneList.logic";
import {
  type CardSource,
  type ChatGroup,
  chatName,
  groupCards,
  laterTimes,
  type NeedCard,
  needCards,
  type WaitingChat,
} from "../phoneNeeds/phoneNeedsData";

/**
 * Fleet fork: the Me list, one set of cards for the phone, the computer and a chat's Agent asks.
 * What the one list's number counts (every Needs you entry and test card) is a counted card, so
 * the filters add up to it; anything else that is open (a hot fix ticket, a chat only its own
 * machine says is waiting) is listed apart.
 */
export type MeSource =
  | CardSource
  | {
      readonly kind: "test";
      readonly row: ToTestRow;
      /** The test cards themselves, when the hub lists them. */
      readonly cards: ReadonlyArray<ReviewRow>;
    };

export interface MeCard extends Omit<NeedCard, "source"> {
  readonly word: NeedWord;
  /** How many it counts for: one, or an item's test cards. */
  readonly count: number;
  readonly source: MeSource;
}

const WORDS: ReadonlyArray<NeedWord> = ["fix", "approve", "answer", "test"];

const wordOf = (source: CardSource): NeedWord => {
  if (source.kind === "need") return needWord(source.need) ?? "fix";
  if (source.kind === "chat") return source.chat.reason === "approval" ? "approve" : "answer";
  return "fix";
};

const meCard = (card: NeedCard): MeCard => ({
  ...card,
  // The address of an open row names a hot fix this way (rowKey).
  key: card.source.kind === "hotfix" ? `hotfix:${card.source.ticket.id}` : card.key,
  word: wordOf(card.source),
  count: 1,
});

const testCard = (row: ToTestRow, review: ReadonlyArray<ReviewRow>): MeCard => ({
  key: `test:${row.threadId}:${row.item.number}`,
  type: "question",
  ticket: false,
  chatKey: row.threadId,
  chatName: chatName(row.chat, row.app),
  app: row.app,
  threadId: row.threadId,
  environmentId: row.environmentId,
  item: { number: row.item.number, title: row.item.title },
  at: "",
  word: "test",
  count: row.toTest,
  source: {
    kind: "test",
    row,
    cards: review.filter(
      (card) =>
        card.kind === "test" && card.threadId === row.threadId && card.item.id === row.item.id,
    ),
  },
});

/** The counted cards: every entry in the hub's order, then the items with test cards. */
export const meCards = (list: {
  readonly needs: ReadonlyArray<Need>;
  readonly toTest?: ReadonlyArray<ToTestRow> | undefined;
  readonly review?: ReadonlyArray<ReviewRow> | undefined;
}): ReadonlyArray<MeCard> => [
  ...needCards(
    list.needs.filter((need) => needWord(need) !== null),
    [],
    [],
  ).map(meCard),
  ...(list.toTest ?? [])
    .filter((row) => row.toTest > 0)
    .map((row) => testCard(row, list.review ?? [])),
];

/**
 * What is open but not in the number: hot fix tickets, and chats their own machine says wait on a
 * pop-up that the hub hasn't listed. A chat with anything on the list is one card there already.
 */
export const openCards = (
  tickets: ReadonlyArray<Hotfix>,
  waiting: ReadonlyArray<WaitingChat>,
  counted: ReadonlyArray<MeCard>,
): ReadonlyArray<MeCard> => {
  const listed = new Set(
    counted.flatMap((card) => (card.source.kind === "need" ? [card.threadId] : [])),
  );
  return needCards(
    [],
    tickets,
    waiting.filter((chat) => !listed.has(chat.threadId)),
  ).map(meCard);
};

export interface MeFilter {
  readonly chat: string | null;
  readonly word: NeedWord | null;
}

export const NO_FILTER: MeFilter = { chat: null, word: null };

const matches = (card: MeCard, filter: MeFilter) =>
  (filter.chat === null || card.chatKey === filter.chat) &&
  (filter.word === null || card.word === filter.word);

/** How many the cards count for, as the Me number adds them. */
export const countOf = (cards: ReadonlyArray<MeCard>) =>
  cards.reduce((n, card) => n + card.count, 0);

/** One chat's cards: `count` to answer here, and its test cards (drawn or not). */
export interface MeGroup extends ChatGroup<MeCard> {
  readonly tests: number;
}

export interface MeView {
  readonly groups: ReadonlyArray<MeGroup>;
  readonly open: ReadonlyArray<MeCard>;
  /** The counted cards with this chat filter: all of them, and by word. */
  readonly total: number;
  readonly words: ReadonlyArray<{ readonly word: NeedWord; readonly n: number }>;
  readonly chats: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly count: number;
  }>;
  /** The filter as it applies: a chat with nothing left is no filter. */
  readonly filter: MeFilter;
  /** Test cards left to For your review in this view. */
  readonly testsApart: number;
  /** The cards J / K walk, as drawn. */
  readonly keys: ReadonlyArray<string>;
}

/** By chat, then by work item, each where its first card is. */
function groupMe(cards: ReadonlyArray<MeCard>, drawTests: boolean): ReadonlyArray<MeGroup> {
  return groupCards(cards).flatMap((group) => {
    const flat = group.items.flatMap((item) => item.cards);
    const tests = countOf(flat.filter((card) => card.word === "test"));
    const items = group.items
      .map((item) => ({
        ...item,
        cards: drawTests ? item.cards : item.cards.filter((card) => card.word !== "test"),
      }))
      .filter((item) => item.cards.length > 0);
    return items.length === 0 ? [] : [{ ...group, items, tests, count: countOf(flat) - tests }];
  });
}

/**
 * The list as one screen shows it. Test cards count everywhere but are drawn only when he asks
 * for them (Test, or one chat): the rest of the time they are in For your review, just below.
 */
export function meView(
  cards: ReadonlyArray<MeCard>,
  open: ReadonlyArray<MeCard>,
  asked: MeFilter,
): MeView {
  const chats = new Map<string, { key: string; name: string; count: number }>();
  const addTo = (card: MeCard, count: number) =>
    chats.set(card.chatKey, {
      key: card.chatKey,
      name: chats.get(card.chatKey)?.name ?? card.chatName,
      count: (chats.get(card.chatKey)?.count ?? 0) + count,
    });
  for (const card of cards) addTo(card, card.count);
  for (const card of open) addTo(card, 0);
  const filter = {
    ...asked,
    chat: asked.chat !== null && chats.has(asked.chat) ? asked.chat : null,
  };
  const inChat = cards.filter((card) => matches(card, { chat: filter.chat, word: null }));
  const shown = inChat.filter((card) => matches(card, filter));
  const drawTests = filter.word === "test" || filter.chat !== null;
  const groups = groupMe(shown, drawTests);
  const openShown = open.filter((card) => matches(card, filter));
  return {
    groups,
    open: openShown,
    total: countOf(inChat),
    words: WORDS.map((word) => ({ word, n: countOf(inChat.filter((card) => card.word === word)) })),
    chats: [...chats.values()],
    filter,
    testsApart: drawTests ? 0 : countOf(shown.filter((card) => card.word === "test")),
    keys: [...groups.flatMap((group) => group.items.flatMap((item) => item.cards)), ...openShown]
      .filter((card) => card.word !== "test")
      .map((card) => card.key),
  };
}

/** What a chat's Agent asks lists: all it waits on Rigo for that isn't on a numbered item. */
export const agentAskCards = (
  needs: ReadonlyArray<Need>,
  threadId: string,
): ReadonlyArray<MeCard> =>
  meCards({
    needs: needs.filter(
      (need) => need.threadId === threadId && (need.item === null || need.item.number === 0),
    ),
  });

/** A chat's own Me: the Me list's cards for that chat, its items' test cards included. */
export const chatMeCards = (
  list: Parameters<typeof meCards>[0],
  threadId: string,
): ReadonlyArray<MeCard> => meCards(list).filter((card) => card.threadId === threadId);

/** The address's card: one that named a chat's questions together opens the first of them. */
export function openCardKey(key: string | null, cards: ReadonlyArray<MeCard>): string | null {
  if (!key?.startsWith("asks:")) return key;
  const threadId = key.slice("asks:".length);
  const first = cards.find((card) => card.threadId === threadId && card.word === "answer");
  return first?.key ?? key;
}

/** The question as the computer's answer screen takes it; null when it answers another way. */
export const askOfNeed = (asks: ReadonlyArray<Ask>, need: Need): Ask | null =>
  asks.find(
    (ask) =>
      ask.threadId === need.threadId &&
      (need.chatAsk !== undefined
        ? ask.chatAsk === need.chatAsk
        : ask.chatAsk === undefined &&
          ask.item.id === need.item?.id &&
          (ask.question ?? undefined) === need.question &&
          need.kind === "question"),
  ) ?? null;

/** Whether Later can put it off: not a chat on a pop-up, a finding or the hub's own entries. */
export const canSnooze = (need: Need): boolean =>
  need.finding === undefined &&
  need.loginExpiry === undefined &&
  need.machineKey === undefined &&
  need.chatWaiting === undefined;

/** Later's choices: the phone's three, and tonight at a computer while that is over an hour off. */
export function laterChoices(now: Date, computer: boolean) {
  const times = laterTimes(now);
  const tonight = new Date(now);
  tonight.setHours(19, 0, 0, 0);
  const soon = now.getTime() + 60 * 60_000;
  return computer && tonight.getTime() > soon
    ? [
        ...times.filter((time) => time.until.getDate() === now.getDate()),
        { label: "Tonight 7 pm", until: tonight },
        ...times.filter((time) => time.until.getDate() !== now.getDate()),
      ]
    : times;
}

/** A question this long is easier to read in the main area. */
export const isLong = (text: string, why: string | null) => text.length + (why?.length ?? 0) > 500;

/** Steps ticked in this browser, by entry; the entries ticked longest ago are dropped. */
export type TickedSteps = Readonly<Record<string, ReadonlyArray<string>>>;
const KEPT_ENTRIES = 40;

/** A step's own mark: a reworded step reads as not done. */
export const stepKey = (step: { readonly text: string }, index: number) => `${index}:${step.text}`;

export function toggleStep(ticked: TickedSteps, entry: string, step: string): TickedSteps {
  const was = ticked[entry] ?? [];
  const next = was.includes(step) ? was.filter((key) => key !== step) : [...was, step];
  const others = Object.entries(ticked).filter(([key]) => key !== entry);
  return Object.fromEntries([
    ...others.slice(-(KEPT_ENTRIES - 1)),
    ...(next.length > 0 ? [[entry, next] as const] : []),
  ]);
}

/** A step's link, only when it is a web address. */
export const stepUrl = (url: string | undefined): string | null =>
  url !== undefined && /^https?:\/\//i.test(url) ? url : null;
