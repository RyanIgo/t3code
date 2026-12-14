import type { ReviewView } from "../../components/review/reviewWindow";
import { waitsForTest } from "../repoItems/repoItemsData";
import { FOLDED_GROUPS, groupItems, type WorkItem } from "../workItems/workItems";

/**
 * Fleet fork: one Work Items page. A chat's own address shows its Work Items list on the
 * left, a middle column that toggles Work Item ⇄ Chat, and the right panel at one shared width,
 * so the middle keeps its width in both. A repo's Work Item link lands here. The rules are pure
 * so they can be tested.
 */

/** The release flag the page sits behind. */
export const ONE_PAGE_FLAG = "25aed9e1b8e2";

/** The right panel's width on the one page: one for every chat and both toggle states. */
export const ONE_PAGE_PANEL_WIDTH_KEY = "t3code:one-page-panel-width";

/**
 * What the middle column shows. A chat with no Work Items opens as just the chat, unless an
 * address asked for its items or Work Items was picked on this chat; otherwise the last pick.
 */
export function onePageView(input: {
  readonly stored: ReviewView;
  readonly loaded: boolean;
  readonly empty: boolean;
  /** Work Items was picked on this chat, or its address names an item or panel. */
  readonly asked: boolean;
}): ReviewView {
  if (input.loaded && input.empty && !input.asked) return "chat";
  return input.stored;
}

/**
 * Where the right panel keeps its width. The one page uses one width for every chat and both
 * toggle states, so the middle column (and the panel) never move when Work Item ⇄ Chat flips.
 * Off it, as before: per chat, the Work Items view apart from the chat.
 */
export function rightPanelWidthKey(input: {
  readonly onePage: boolean;
  readonly itemsView: boolean;
  readonly threadKey: string | null;
}): string {
  if (input.onePage) return ONE_PAGE_PANEL_WIDTH_KEY;
  return input.itemsView
    ? `t3code:items-browser-width:${input.threadKey}`
    : `t3code:preview-panel-width:${input.threadKey}`;
}

/** Whether the Work Items list stands beside the middle column: once the chat has any. */
export const onePageListShown = (input: {
  readonly view: ReviewView;
  readonly loaded: boolean;
  readonly empty: boolean;
}): boolean => input.view === "items" || !(input.loaded && input.empty);

/** An item another chat of the repo has for Rigo, from the hub's home summary. */
export interface OtherItem {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly number: number;
  readonly title: string;
  readonly why: string;
  readonly toTest: boolean;
}

/**
 * What the repo's other chats have for Rigo, from the one summary the hub already keeps (no
 * read per chat): each chat's items that need him, those waiting for a test first.
 */
export function otherItems(
  home: {
    readonly repos: ReadonlyArray<{
      readonly app: string | null;
      readonly chats: ReadonlyArray<{
        readonly threadId: string;
        readonly environmentId: string | null;
        readonly chat: string | null;
        readonly needsYou: ReadonlyArray<{
          readonly number: number;
          readonly title: string;
          readonly why: string;
        }>;
      }>;
    }>;
  } | null,
  app: string | null,
  threadId: string,
): ReadonlyArray<OtherItem> {
  if (home === null || app === null) return [];
  const items = (home.repos.find((repo) => repo.app === app)?.chats ?? [])
    .filter((chat) => chat.threadId !== threadId)
    .flatMap((chat) =>
      chat.needsYou.map((item) => ({
        threadId: chat.threadId,
        environmentId: chat.environmentId,
        chat: chat.chat,
        number: item.number,
        title: item.title,
        why: item.why,
        toTest: /^\d+ to test$/.test(item.why),
      })),
    );
  return [...items.filter((item) => item.toTest), ...items.filter((item) => !item.toTest)];
}

/** One stop on the page's J / K / N walk: an item and the chat it opens on. */
export interface WalkStop {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly number: number;
  readonly toTest: boolean;
}

/**
 * The walk in the order the list draws it: this chat's items (its open groups, folded ones and
 * done left out), then the repo's other chats' items shown under the list.
 */
export function walkOrder(
  own: {
    readonly threadId: string;
    readonly environmentId: string | null;
    readonly items: ReadonlyArray<WorkItem>;
  },
  others: ReadonlyArray<OtherItem>,
): ReadonlyArray<WalkStop> {
  const ownStops = groupItems(own.items)
    .filter((group) => !FOLDED_GROUPS.has(group.id))
    .flatMap((group) => group.items)
    .map((item) => ({
      threadId: own.threadId,
      environmentId: own.environmentId,
      number: item.number,
      toTest: waitsForTest(item),
    }));
  const otherStops = others.map((item) => ({
    threadId: item.threadId,
    environmentId: item.environmentId,
    number: item.number,
    toTest: item.toTest,
  }));
  // An item pinned and needing you is listed once.
  const seen = new Set<string>();
  return [...ownStops, ...otherStops].filter((stop) => {
    const key = `${stop.threadId}:${stop.number}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type Current = { readonly threadId: string; readonly number: number } | null;

const indexOf = (order: ReadonlyArray<WalkStop>, current: Current): number =>
  current === null
    ? -1
    : order.findIndex(
        (stop) => stop.threadId === current.threadId && stop.number === current.number,
      );

/** J / K: the stop after or before the open item, or null at an end. */
export function stepWalk(
  order: ReadonlyArray<WalkStop>,
  current: Current,
  by: 1 | -1,
): WalkStop | null {
  if (order.length === 0) return null;
  const at = indexOf(order, current);
  if (at < 0) return by === 1 ? (order[0] ?? null) : (order.at(-1) ?? null);
  return order[at + by] ?? null;
}

/** N and Next to test: the next item waiting for a test after the open one, wrapping round. */
export function nextTestStop(order: ReadonlyArray<WalkStop>, current: Current): WalkStop | null {
  const at = indexOf(order, current);
  const after = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))];
  return after.find((stop) => stop.toTest && indexOf([stop], current) < 0) ?? null;
}

/**
 * The chat's details box on the one page: always a pop-up, never a column beside the chat, so
 * the middle column is as wide over the chat as over the item.
 */
export const onePageDetailsMode = (
  onePage: boolean,
  resolved: "inline" | "popover",
): "inline" | "popover" => (onePage ? "popover" : resolved);

/**
 * A ticket chat's ticket on the one page: never a column beside the chat (it still shows atop the
 * open right panel, or in the details box), for the same reason.
 */
export const onePageTicketPlacement = <P extends string>(
  onePage: boolean,
  resolved: P,
): P | "none" => (onePage && resolved === "aside" ? "none" : resolved);

/** The Work Items list's width on the one page (the list column is w-56). */
export const ONE_PAGE_LIST_WIDTH = 224;
/** The middle column (the item or the chat) never gets narrower than this. */
export const ONE_PAGE_MIDDLE_MIN_WIDTH = 560;
/** The right panel's own minimum, as the panel keeps it. */
export const ONE_PAGE_PANEL_MIN_WIDTH = 360;

/**
 * How the one page shares its row. The middle keeps its minimum; the right panel takes only what
 * is left after the middle and the list (its remembered width and its drag are capped to that).
 * When even the panel's minimum can't fit beside the list, the list folds away, never the middle.
 * `rowWidth` null: not measured yet, so the list shows.
 */
export function onePageLayout(input: {
  readonly rowWidth: number | null;
  readonly listWanted: boolean;
  readonly panelOpen: boolean;
}): { readonly list: boolean; readonly reserved: number } {
  const needed =
    ONE_PAGE_LIST_WIDTH +
    ONE_PAGE_MIDDLE_MIN_WIDTH +
    (input.panelOpen ? ONE_PAGE_PANEL_MIN_WIDTH : 0);
  const list = input.listWanted && (input.rowWidth === null || input.rowWidth >= needed);
  return { list, reserved: onePageReservedWidth(list) };
}

/** What the right panel leaves the rest of the row: the middle's minimum, and the list if shown. */
export const onePageReservedWidth = (list: boolean): number =>
  ONE_PAGE_MIDDLE_MIN_WIDTH + (list ? ONE_PAGE_LIST_WIDTH : 0);

/** The right panel's widest on the one page: the row less what the middle and list keep. */
export const onePagePanelMax = (rowWidth: number, reserved: number): number =>
  Math.max(ONE_PAGE_PANEL_MIN_WIDTH, Math.floor(rowWidth) - reserved);
