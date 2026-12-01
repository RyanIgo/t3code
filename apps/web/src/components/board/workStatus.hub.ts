/**
 * Fleet fork: the hub's entry to the Board's rulebook (workStatus.logic). The hub bundles this
 * file and runs it on what it knows (items, sheets, notes) so phones and agents see the same rows
 * as the Board. It has no chats yet: their rows appear once machines report them.
 */
import type { DeskView } from "./desk.logic";
import { waitingOnYou } from "./desk.logic";
import { collectPrs } from "./deskPrs.logic";
import { liveTodos, openDecisions, parseDeskNotes, plannerTodos } from "./deskNotes.logic";
import type { SheetSummary } from "./deskSheets.logic";
import { behindGroup } from "./nowGroups.logic";
import { isShipped } from "./wrapUp.logic";
import { buildNowEntries } from "./workStatus.logic";

/** One row as plain data: who moves it, the verb, why, and where it opens. */
export interface HubStatusRow {
  readonly key: string;
  readonly app: string;
  readonly verb: string;
  readonly title: string;
  readonly ask: string | null;
  /** "rigo" when it's his move; otherwise which behind-the-scenes group it sits in. */
  readonly holder: "rigo" | "working" | "deploy" | "waiting" | "wrapup" | "finished" | "release";
  readonly priority: string | null;
  readonly minutes: number | null;
  readonly since: string | null;
  readonly lastMove: { readonly at: string | null; readonly text: string } | null;
  readonly href: string | null;
}

const noop = () => undefined;

export function hubStatus(input: {
  readonly desk: DeskView;
  readonly notesDocument: string | null;
  readonly sheets: ReadonlyArray<SheetSummary>;
  readonly nowMs: number;
  /** The hub's address, for the Board links on each row. */
  readonly origin: string;
}): { readonly at: string; readonly rows: ReadonlyArray<HubStatusRow> } {
  // The rules build Board links from the page's address; outside a browser, lend them the hub's.
  if (typeof window === "undefined") {
    Object.assign(globalThis, { window: { location: { origin: input.origin } } });
  }
  const items = input.desk.items;
  const notes = parseDeskNotes(input.notesDocument);
  const isShippedUrl = (url: string) => {
    const item = items.find((entry) => entry.url === url);
    return item !== undefined && isShipped(item);
  };
  const { entries } = buildNowEntries(
    {
      nowMs: input.nowMs,
      sheets: input.sheets,
      chats: [],
      waiting: waitingOnYou(items),
      prs: collectPrs(items, []),
      appOf: () => null,
      apps: input.desk.apps ?? [],
      items,
      notes,
      decisions: openDecisions(notes),
      todos: liveTodos(plannerTodos(notes), isShippedUrl),
      onOpenChat: noop,
      onOpenItem: noop,
      onOpenPr: noop,
      onOpenSheet: noop,
    },
    { say: noop, closeSheet: noop, saveInboxNote: noop },
  );
  return {
    at: new Date(input.nowMs).toISOString(),
    rows: entries.map((entry) => ({
      key: entry.key,
      app: entry.app,
      verb: entry.badge,
      title: entry.title,
      ask: entry.ask ?? null,
      holder: entry.mine ? "rigo" : entry.fold === "release" ? "release" : behindGroup(entry),
      priority: entry.priority ?? null,
      minutes: entry.minutes ?? null,
      since: entry.since ?? null,
      lastMove: entry.moved ?? null,
      href: entry.href ?? null,
    })),
  };
}
