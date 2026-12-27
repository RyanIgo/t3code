import type { ReviewRow } from "../needs/needsData";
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
  /** "now" where work has stopped, else it waits for the next check-in. */
  readonly when: "now" | "checkin";
  /** A Me list card (a question, an approval, an item's review), or a sketch to mark. */
  readonly card: MeCard | null;
  readonly sketch: ReviewRow | null;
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

/** The hub's word when it sends one; else what stopped work (an agent, a release) is now. */
function whenOf(card: MeCard, kind: TurnKind): "now" | "checkin" {
  if (card.source.kind === "need" && card.source.need.when) return card.source.need.when;
  return kind === "stopped" || kind === "release" ? "now" : "checkin";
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
      when: whenOf(card, kind),
      card,
      sketch: null,
    };
  });
  for (const row of review) {
    if (row.kind === "test") continue;
    rows.push({
      key: `sketch:${row.id}`,
      kind: "sketch",
      unblocks: `Building ${itemName(row.item)}`,
      at: row.at,
      when: "checkin",
      card: null,
      sketch: row,
    });
  }
  return rows.toSorted((a, b) => RANK[a.kind] - RANK[b.kind] || time(a.at) - time(b.at));
}
