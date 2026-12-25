import type { ReviewRow } from "../needs/needsData";
import { useNeeds } from "../needs/needsData";

/**
 * Fleet fork: the review queue. Finished work that needs desk time (test
 * cards, mockups and sheets to mark) is its own list under Needs you, apart from it: Needs you
 * keeps the one-tap decisions.
 */

export type ReviewKind = ReviewRow["kind"];
export type ReviewWhere = "phone" | "computer";

/** The queue's rows from the one Needs you read; empty off the hub or on an older hub. */
export function useReviewRows(): ReadonlyArray<ReviewRow> {
  return useNeeds().review ?? [];
}

export const KIND_LABEL: Record<ReviewKind, string> = {
  test: "Test card",
  mockup: "Mockup to mark",
  sheet: "Sheet to mark",
};

const KIND_PLURAL: Record<ReviewKind, string> = {
  test: "Tests",
  mockup: "Mockups",
  sheet: "Sheets",
};

/**
 * his review lives on the item, so an item's test cards are one row here (its oldest),
 * which opens the item. Mockups and sheets stay one row each.
 */
export function oneReviewPerItem(rows: ReadonlyArray<ReviewRow>): ReadonlyArray<ReviewRow> {
  const seen = new Set<string>();
  return rows
    .toSorted((a, b) => a.at.localeCompare(b.at))
    .filter((row) => {
      if (row.kind !== "test") return true;
      const key = `${row.threadId}:${row.item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** A row older than this many days turns red: its chat should refresh or withdraw it. */
export const OLD_DAYS = 3;

/** Whole days a row has waited. */
export function daysWaiting(at: string, nowMs: number): number {
  const ms = nowMs - Date.parse(at);
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 86_400_000) : 0;
}

/** "since 13:50" today, "2 days" after; null when the time can't be read. */
export function waitingLabel(at: string, nowMs: number): string | null {
  const when = Date.parse(at);
  if (!Number.isFinite(when)) return null;
  const days = daysWaiting(at, nowMs);
  if (days >= 1) return `${days} day${days === 1 ? "" : "s"}`;
  const time = new Date(when).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `since ${time}`;
}

export interface ReviewFilter {
  readonly kind: ReviewKind | null;
  readonly where: ReviewWhere | null;
}

/** A row with no stated place fits either filter: the agent didn't say it needs a computer. */
export function filterRows(
  rows: ReadonlyArray<ReviewRow>,
  filter: ReviewFilter,
): ReadonlyArray<ReviewRow> {
  return rows.filter(
    (row) =>
      (filter.kind === null || row.kind === filter.kind) &&
      (filter.where === null || row.where === null || row.where === filter.where),
  );
}

/** The kind chips with their counts, empty kinds left out. */
export function kindChips(
  rows: ReadonlyArray<ReviewRow>,
): ReadonlyArray<{ readonly kind: ReviewKind; readonly label: string; readonly n: number }> {
  return (["test", "mockup", "sheet"] as const)
    .map((kind) => ({
      kind,
      label: KIND_PLURAL[kind],
      n: rows.filter((row) => row.kind === kind).length,
    }))
    .filter((chip) => chip.n > 0);
}

/** How many rows fit each place (an unstated one fits both). */
export function whereCounts(rows: ReadonlyArray<ReviewRow>): Record<ReviewWhere, number> {
  return {
    phone: rows.filter((row) => row.where !== "computer").length,
    computer: rows.filter((row) => row.where !== "phone").length,
  };
}

export interface ReviewGroup {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly app: string | null;
  readonly machine: string | null;
  readonly rows: ReadonlyArray<ReviewRow>;
}

/**
 * Grouped by chat, the chat whose oldest row has waited longest first; rows oldest first within.
 */
export function reviewGroups(rows: ReadonlyArray<ReviewRow>): ReadonlyArray<ReviewGroup> {
  const groups = new Map<string, ReviewRow[]>();
  for (const row of rows) {
    const list = groups.get(row.threadId) ?? [];
    list.push(row);
    groups.set(row.threadId, list);
  }
  return [...groups.values()]
    .map((list) => {
      const sorted = list.toSorted((a, b) => a.at.localeCompare(b.at));
      const first = sorted[0]!;
      return {
        threadId: first.threadId,
        environmentId: first.environmentId,
        chat: first.chat,
        app: first.app,
        machine: first.machine ?? null,
        rows: sorted,
      };
    })
    .toSorted((a, b) => a.rows[0]!.at.localeCompare(b.rows[0]!.at));
}

/** The card's first line (its title); the rest are its steps. */
export function cardLines(text: string): { readonly title: string; readonly steps: string[] } {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    title: lines[0] ?? "",
    steps: lines.slice(1).map((line) => line.replace(/^\d+[.)]\s*/, "")),
  };
}

/** A hub page (…/a/<id>: a mockup or sheet) opens inside the pop-up; other links open outside. */
export function opensInside(link: string | null): boolean {
  if (!link) return false;
  try {
    const url = new URL(link);
    return /^https?:$/.test(url.protocol) && /^\/a\/[A-Za-z0-9_-]{6,}\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}
