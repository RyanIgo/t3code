import { repoName, type RepoNaming } from "../repoAddress";
import type { RepoItemRow } from "../desktopHome/desktopRepoData";
import { type ItemComment, testOutcomes, type WorkItem } from "../workItems/workItems";

/**
 * Fleet fork: a repo's Work Items on a page of its own, `/repos/<name>/items[/<n>]`. The
 * rules are kept pure so they can be tested: the address, how the list is grouped and filtered,
 * which item it opens on, which item comes next, and which preview sits beside the item.
 */

/** The release flag the page and its entry points sit behind. */
export const REPO_ITEMS_FLAG = "92d414b2bd6b";
/** The page tidied (preview-only right side, Desktop/Phone switch, folding groups). */
export const ITEMS_TIDY_FLAG = "bae2c01b669e";

/** What the list shows: everything, only what waits for a test, or one chat's items. */
export type RepoItemsShow = "all" | "test" | `chat:${string}`;

export interface RepoItemsSearch {
  /** `test`, or `chat:<threadId>`; absent for everything. */
  readonly show?: string;
  /** The chat an item number belongs to, when two chats of the repo use the same number. */
  readonly chat?: string;
}

/** Reads the address's search part; anything it doesn't know is dropped. */
export function parseRepoItemsSearch(search: Record<string, unknown>): RepoItemsSearch {
  const show = typeof search.show === "string" ? search.show : undefined;
  const chat = typeof search.chat === "string" && search.chat ? search.chat : undefined;
  return {
    ...(show === "test" || (show?.startsWith("chat:") && show.length > 5) ? { show } : {}),
    ...(chat ? { chat } : {}),
  };
}

export const showOf = (search: RepoItemsSearch): RepoItemsShow =>
  (search.show as RepoItemsShow | undefined) ?? "all";

/** An item number from the address, or null when it isn't one. */
export function itemNumberOf(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d{1,7}$/.test(raw)) return null;
  const number = Number(raw);
  return number > 0 ? number : null;
}

/** The page's address: the list, or one item open, keeping the list's filter. */
export function repoItemsAddress(
  name: string,
  item?: number | null,
  options: { readonly show?: RepoItemsShow; readonly chat?: string | null } = {},
): string {
  const path = `/repos/${encodeURIComponent(name)}/items${item ? `/${item}` : ""}`;
  const params = new URLSearchParams();
  if (options.show && options.show !== "all") params.set("show", options.show);
  if (item && options.chat) params.set("chat", options.chat);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** The address by a repo page's title, from the pages the hub lists. */
export function repoItemsAddressOf(
  repos: ReadonlyArray<RepoNaming>,
  app: string,
  item?: number | null,
  options?: { readonly show?: RepoItemsShow; readonly chat?: string | null },
): string {
  const page = repos.find((entry) => entry.app === app) ?? { app };
  return repoItemsAddress(repoName(page), item, options);
}

/** A row's own key, unique across the repo's chats. */
export const rowKeyOf = (row: Pick<RepoItemRow, "threadId" | "item">): string =>
  `${row.threadId}:${row.item.id}`;

/** The test cards on an item still waiting for a result, oldest first. */
export function openTests(item: Pick<WorkItem, "comments">): ReadonlyArray<ItemComment> {
  const outcomes = testOutcomes(item);
  return item.comments
    .filter((comment) => comment.kind === "test" && outcomes.get(comment.id) === null)
    .toSorted((a, b) => a.at.localeCompare(b.at));
}

/** Waiting for Rigo's test: an open test card (the hub's count, or the cards themselves). */
export const waitsForTest = (item: WorkItem): boolean =>
  item.summary.toTest > 0 || openTests(item).length > 0;

export type RepoItemsGroupId = "test" | "you" | "new" | "agent" | "held";

export interface RepoItemsGroup {
  readonly id: RepoItemsGroupId;
  readonly label: string;
  readonly rows: ReadonlyArray<RepoItemRow>;
  /** The agent's work: drawn greyed. */
  readonly muted: boolean;
}

const GROUPS: ReadonlyArray<Omit<RepoItemsGroup, "rows">> = [
  { id: "test", label: "To test", muted: false },
  { id: "you", label: "Needs you", muted: false },
  { id: "new", label: "New", muted: false },
  { id: "agent", label: "Agent on it", muted: true },
  { id: "held", label: "Waiting or parked", muted: true },
];

function groupOf(row: RepoItemRow): RepoItemsGroupId {
  const { item } = row;
  if (waitsForTest(item)) return "test";
  if (item.summary.needsYou || item.summary.move === "you") return "you";
  if (item.summary.move === "new") return "new";
  if (item.summary.move === "waiting" || item.summary.move === "parked") return "held";
  return "agent";
}

/**
 * The list in its groups: what waits for a test first, then the rest of what waits on Rigo, new
 * items, then the agents' work greyed. Inside a group the order of `rows` is kept (the repo
 * page's: Rigo's move first, newest first). Empty groups are left out.
 */
export function groupRepoItems(rows: ReadonlyArray<RepoItemRow>): ReadonlyArray<RepoItemsGroup> {
  return GROUPS.map((group) => ({
    ...group,
    rows: rows.filter((row) => groupOf(row) === group.id),
  })).filter((group) => group.rows.length > 0);
}

/**
 * Whether a group of the list is folded: what Rigo last chose for it, else the agents' groups
 * start folded unless the open item is in one, and Rigo's groups start open.
 */
export function groupFolded(
  group: Pick<RepoItemsGroup, "id" | "muted" | "rows">,
  openKey: string | null,
  chosen: ReadonlyMap<RepoItemsGroupId, boolean>,
): boolean {
  const choice = chosen.get(group.id);
  if (choice !== undefined) return choice;
  return group.muted && !group.rows.some((row) => rowKeyOf(row) === openKey);
}

/**
 * A chat counts as read once its items loaded or its read failed, so a chat whose machine or
 * hub can't be reached leaves the list showing the others instead of "Loading…" forever.
 */
export const chatSettled = (chat: {
  readonly loaded: boolean;
  readonly error: string | null;
}): boolean => chat.loaded || chat.error !== null;

/** The rows the list shows for a filter. */
export function filterRepoItems(
  rows: ReadonlyArray<RepoItemRow>,
  show: RepoItemsShow,
): ReadonlyArray<RepoItemRow> {
  if (show === "all") return rows;
  if (show === "test") return rows.filter((row) => waitsForTest(row.item));
  const threadId = show.slice("chat:".length);
  return rows.filter((row) => row.threadId === threadId);
}

/** The list's rows in the order they are drawn (group by group): J / K and Next walk this. */
const listOrder = (rows: ReadonlyArray<RepoItemRow>): ReadonlyArray<RepoItemRow> =>
  groupRepoItems(rows).flatMap((group) => group.rows);

/**
 * The item the page opens on when the address names none: the first one waiting for Rigo's test,
 * else the first that needs him, else the top of the list. Null for an empty list.
 */
export function firstToOpen(rows: ReadonlyArray<RepoItemRow>): RepoItemRow | null {
  const ordered = listOrder(rows);
  return (
    ordered.find((row) => waitsForTest(row.item)) ??
    ordered.find((row) => row.item.summary.needsYou) ??
    ordered[0] ??
    null
  );
}

/**
 * The row an address's item number opens. Two chats can use the same number: the address's
 * `chat` picks one, else the one waiting for a test, else the first listed.
 */
export function findRow(
  rows: ReadonlyArray<RepoItemRow>,
  number: number,
  chat?: string | null,
): RepoItemRow | null {
  const matches = listOrder(rows).filter((row) => row.item.number === number);
  if (chat) {
    const own = matches.find((row) => row.threadId === chat);
    if (own) return own;
  }
  return matches.find((row) => waitsForTest(row.item)) ?? matches[0] ?? null;
}

/** Whether a row's number is used by another chat of the repo (its address then names its chat). */
export const numberShared = (rows: ReadonlyArray<RepoItemRow>, row: RepoItemRow): boolean =>
  rows.some((other) => other.item.number === row.item.number && other.threadId !== row.threadId);

/**
 * The next item waiting for a test after `current` (wrapping round), not `current` itself; null
 * when no other item waits for one. "Next to test" and the step after Pass / Fail use it.
 */
export function nextToTest(
  rows: ReadonlyArray<RepoItemRow>,
  current: string | null,
): RepoItemRow | null {
  const ordered = listOrder(rows);
  const at = current === null ? -1 : ordered.findIndex((row) => rowKeyOf(row) === current);
  const after = [...ordered.slice(at + 1), ...ordered.slice(0, Math.max(at, 0))];
  return after.find((row) => rowKeyOf(row) !== current && waitsForTest(row.item)) ?? null;
}

/** J / K: the row before or after `current` in the list, or null at an end. */
export function stepRow(
  rows: ReadonlyArray<RepoItemRow>,
  current: string | null,
  by: 1 | -1,
): RepoItemRow | null {
  const ordered = listOrder(rows);
  if (ordered.length === 0) return null;
  const at = current === null ? -1 : ordered.findIndex((row) => rowKeyOf(row) === current);
  if (at < 0) return by === 1 ? (ordered[0] ?? null) : (ordered.at(-1) ?? null);
  return ordered[at + by] ?? null;
}

/** Only an http(s) address can show in the preview pane. */
const webUrl = (url: string | null | undefined): string | null =>
  url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null;

/** The first web address written in a text, if any. */
const firstUrlIn = (text: string): string | null =>
  webUrl(/https?:\/\/[^\s)<>"'\]]+/i.exec(text)?.[0]?.replace(/[.,;:!?]+$/, "") ?? null);

/**
 * The preview beside the item: the first open test card's preview (or a link in its steps), else
 * the item's own link. Null when the item names none.
 */
export function previewFor(item: WorkItem): string | null {
  const test = openTests(item)[0];
  if (test) {
    const fromTest = webUrl(test.preview) ?? firstUrlIn(test.text);
    if (fromTest) return fromTest;
  }
  return webUrl(item.link);
}

/**
 * Whether the open item has just been tested: it waited for a test before and doesn't now. The
 * page then moves on to the next item to test by itself.
 */
export const justTested = (before: WorkItem | null, after: WorkItem | null): boolean =>
  before !== null &&
  after !== null &&
  before.id === after.id &&
  waitsForTest(before) &&
  !waitsForTest(after);

/** The chips over the list: everything, what waits for a test, and one per chat of the repo. */
export function showChips(
  rows: ReadonlyArray<RepoItemRow>,
  chats: ReadonlyArray<{ readonly threadId: string; readonly chat: string | null }>,
): ReadonlyArray<{ readonly show: RepoItemsShow; readonly label: string; readonly count: number }> {
  return [
    { show: "all" as const, label: "All", count: rows.length },
    { show: "test" as const, label: "To test", count: filterRepoItems(rows, "test").length },
    ...chats.map((chat) => ({
      show: `chat:${chat.threadId}` as const,
      label: chat.chat || chat.threadId.slice(0, 8),
      count: filterRepoItems(rows, `chat:${chat.threadId}`).length,
    })),
  ];
}
