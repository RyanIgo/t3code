import type { ReviewRow } from "../needs/needsData";
import { splitAsk } from "../phoneNeeds/phoneNeedsData";
import { shortLinks } from "../phoneNow/phoneNowData";
import { cardLines } from "../reviewQueue/reviewQueueData";
import type { MeCard } from "./meList.logic";

/** What a row on Your turn is, which also says how much waits on it. */
export type TurnKind = "stopped" | "release" | "review" | "sketch" | "choice" | "after";

export const TURN_LABEL: Record<TurnKind, string> = {
  stopped: "Agent stopped",
  release: "Release waits",
  review: "Review",
  sketch: "Sketch",
  choice: "Question",
  after: "After release",
};

// Most waiting on it first: a stopped agent, then a release, then a finished item, then a build.
const RANK: Record<TurnKind, number> = {
  stopped: 0,
  release: 1,
  review: 2,
  sketch: 3,
  choice: 4,
  after: 5,
};

export interface TurnRow {
  readonly key: string;
  readonly kind: TurnKind;
  /** What his answer unblocks, in a line. */
  readonly unblocks: string;
  readonly at: string;
  /** A Me list card (a question, an approval, an item's review), or a sketch to mark. */
  readonly card: MeCard | null;
  readonly sketch: ReviewRow | null;
  /** The check-in it waits for ("12:30"), or null for a Now ask. */
  readonly checkIn: string | null;
}

/** The check-in the hub put a card off to; anything it doesn't say is Now. */
function checkInOf(card: MeCard): string | null {
  const { source } = card;
  if (source.kind === "need") return source.need.checkIn ?? null;
  if (source.kind === "test") return source.row.checkIn ?? null;
  return null;
}

function kindOf(card: MeCard): TurnKind {
  const { source } = card;
  if (source.kind === "test") return "review";
  if (source.kind === "chat") return "stopped";
  if (source.kind !== "need") return "choice";
  const { need } = source;
  if (need.type === "post-release") return "after";
  if (need.type === "pre-release" || need.kind === "approval" || need.batch !== undefined)
    return "release";
  if (need.type === "blocking" || need.kind === "stuck" || need.kind === "issue") return "stopped";
  return "choice";
}

const itemName = (item: { readonly number: number; readonly title: string } | null) =>
  item && item.number > 0 ? `#${item.number} ${item.title}` : "this work";

function unblocksOf(card: MeCard, kind: TurnKind): string {
  const { source } = card;
  if (source.kind === "need" && source.need.changes) return source.need.changes;
  if (kind === "review") return `Shipping ${itemName(card.item)}`;
  if (kind === "release") return "The release it belongs to";
  if (kind === "stopped") return `${card.chatName} is stopped until you answer`;
  if (kind === "after") return `Closing out ${itemName(card.item)}`;
  return `The agent's next step on ${itemName(card.item)}`;
}

const time = (at: string) => {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
};

/** A review card's line for the list: its judgment sentence, else its title, never cut short. */
export const reviewLine = (row: Pick<ReviewRow, "text" | "judge">): string =>
  row.judge ?? cardLines(row.text).title;

/**
 * Your turn: every question, review and sketch waiting on him in one list, most waiting on it
 * first, oldest first within that. Stuck and held items are the auditor's, never here.
 */
export function yourTurn(
  cards: ReadonlyArray<MeCard>,
  review: ReadonlyArray<ReviewRow>,
): ReadonlyArray<TurnRow> {
  const rows: TurnRow[] = cards.map((card) => {
    const kind = kindOf(card);
    const at =
      card.source.kind === "test"
        ? (card.source.cards.map((row) => row.at).toSorted()[0] ?? card.at)
        : card.at;
    return {
      key: card.key,
      kind,
      unblocks: unblocksOf(card, kind),
      at,
      card,
      sketch: null,
      checkIn: checkInOf(card),
    };
  });
  for (const row of review) {
    if (row.kind === "test") continue;
    rows.push({
      key: `sketch:${row.id}`,
      kind: "sketch",
      unblocks: `Building ${itemName(row.item)}`,
      at: row.at,
      card: null,
      sketch: row,
      checkIn: row.checkIn ?? null,
    });
  }
  return rows.toSorted((a, b) => RANK[a.kind] - RANK[b.kind] || time(a.at) - time(b.at));
}

/** How much a row counts for in the one waiting number: an item's test cards, or one. */
const turnWeight = (row: TurnRow): number => row.card?.count ?? 1;

export interface TurnGroups {
  /** Work has stopped on these: they tell him as they come in. */
  readonly now: ReadonlyArray<TurnRow>;
  /** What waits for the next check-in, and that check-in's label ("12:30"). */
  readonly later: ReadonlyArray<TurnRow>;
  readonly slot: string | null;
  readonly nowCount: number;
  readonly laterCount: number;
}

/** Your turn split as the drawer shows it: Now, then the next check-in, oldest first in each. */
export function turnGroups(rows: ReadonlyArray<TurnRow>): TurnGroups {
  const byAge = rows.toSorted((a, b) => time(a.at) - time(b.at));
  const now = byAge.filter((row) => row.checkIn === null);
  const later = byAge.filter((row) => row.checkIn !== null);
  const count = (list: ReadonlyArray<TurnRow>) =>
    list.reduce((sum, row) => sum + turnWeight(row), 0);
  return {
    now,
    later,
    slot: later.map((row) => row.checkIn!).toSorted(bySlot)[0] ?? null,
    nowCount: count(now),
    laterCount: count(later),
  };
}

/** Check-in labels in the day's order ("9:00" before "12:30"). */
function bySlot(a: string, b: string): number {
  const minutes = (label: string) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(label);
    return match ? Number(match[1]) * 60 + Number(match[2]) : Number.MAX_SAFE_INTEGER;
  };
  return minutes(a) - minutes(b) || a.localeCompare(b);
}

/** The count's words: "2 now · 4 at 12:30", "4 at 12:30", or null when nothing waits. */
export function turnCountLabel(groups: Pick<TurnGroups, "nowCount" | "laterCount" | "slot">) {
  const parts = [
    groups.nowCount > 0 ? `${groups.nowCount} now` : null,
    groups.laterCount > 0 ? `${groups.laterCount} at ${groups.slot ?? "the next check-in"}` : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** A row's one line, folded in the drawer: what to do, never the item's name again. */
export function turnTitle(row: TurnRow): string {
  if (row.sketch) {
    const { text, link } = row.sketch;
    return (link ? text.replace(link, "") : text).trim().split("\n")[0] ?? "";
  }
  const source = row.card?.source;
  if (!source) return "";
  if (source.kind === "test") {
    const first = source.cards[0];
    return first ? reviewLine(first) : `${source.row.toTest} to review on this item`;
  }
  if (source.kind === "need")
    return splitAsk(shortLinks(source.need.text)).what.split("\n")[0] ?? "";
  if (source.kind === "chat")
    return source.chat.reason === "approval"
      ? "Waiting in the chat for your approval"
      : "Waiting in the chat for your answer";
  return source.ticket.title;
}
