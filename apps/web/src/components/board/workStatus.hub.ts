/**
 * Fleet fork: the hub's entry to the Board's rulebook (workStatus.logic). The hub bundles this
 * file and runs it on what it knows (items, sheets, notes) so phones and agents see the same rows
 * as the Board. Each machine's T3 reports its chats (background/FleetHubReporter); a machine
 * not heard from for a few minutes counts as offline and its chats drop out.
 */
import { type EnvironmentId, OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import * as Schema from "effect/Schema";

import { resolveSidebarThreadStatus } from "../../threadStatus.logic";
import type { CardChatState } from "./boardCards.logic";
import { cardChatOf } from "./cardChat.logic";
import { isOrchestratorTitle } from "../command/fleetOrchestrator";
import type { DeskView } from "./desk.logic";
import { waitingOnYou } from "./desk.logic";
import { collectPrs } from "./deskPrs.logic";
import { liveTodos, openDecisions, parseDeskNotes, plannerTodos } from "./deskNotes.logic";
import type { SheetSummary } from "./deskSheets.logic";
import { behindGroup } from "./nowGroups.logic";
import { isShipped } from "./wrapUp.logic";
import type { BoardThread } from "./useFleetBoardThreads";
import { buildNowEntries, type ThreadState } from "./workStatus.logic";

/** What one machine's T3 last sent: its chats' shells, as on the wire. */
export interface ChatsReport {
  readonly environmentId: string;
  readonly machine: string;
  /** When the hub got it. */
  readonly at: string;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly threads: ReadonlyArray<unknown>;
  /** Set when the machine couldn't build its report: why. */
  readonly error?: string | null;
}

const OFFLINE_MS = 5 * 60_000;
const ASKING = new Set(["approval", "input"]);
// Machines send JSON (dates as text), the same form the server's own JSON encoding produces.
const decodeShell = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadShell));

/**
 * The chats the Board would list (not archived; settled or snoozed only while asking; a delegated
 * chat under its parent only while asking) and every reported chat by id, as the Board sees them.
 */
function reportedChats(reports: ReadonlyArray<ChatsReport>, nowMs: number) {
  const nowIso = new Date(nowMs).toISOString();
  const all: BoardThread[] = [];
  const projectTitles = new Map<string, string>();
  // Per machine: chats it sent, and how many these rules could read (a newer T3 may differ).
  const counts = new Map<string, { sent: number; read: number; problem: string | null }>();
  for (const report of reports) {
    if (nowMs - Date.parse(report.at) > OFFLINE_MS) continue;
    for (const project of report.projects) {
      projectTitles.set(`${report.environmentId}:${project.id}`, project.title);
    }
    const count = { sent: report.threads.length, read: 0, problem: null as string | null };
    counts.set(report.environmentId, count);
    for (const raw of report.threads) {
      try {
        const shell = presentThreadShell(report.environmentId as EnvironmentId, decodeShell(raw));
        all.push({ ...shell, lastVisitedAt: shell.lastVisitedAt ?? null });
        count.read += 1;
      } catch (error) {
        // A shell this hub's rules can't read (a newer T3): left out rather than guessed.
        count.problem ??= String(error).slice(0, 600);
      }
    }
  }
  const asking = (thread: BoardThread) => ASKING.has(resolveSidebarThreadStatus(thread));
  const listed = all.filter(
    (thread) =>
      thread.archivedAt === null &&
      !isOrchestratorTitle(thread.title) &&
      (asking(thread) ||
        (thread.lineage.parentThreadId === null &&
          thread.settledOverride !== "settled" &&
          !effectiveSnoozed(thread, { now: nowIso }))),
  );
  const projectKey = (thread: BoardThread) => `${thread.environmentId}:${thread.projectId}`;
  const chats = listed.map((thread) => cardChatOf(thread, projectKey(thread)));
  const byId = new Map(all.map((thread) => [thread.id as string, thread]));
  const threadOf = (threadId: string): ThreadState | null => {
    const thread = byId.get(threadId);
    if (!thread) return null;
    const chat = cardChatOf(thread, projectKey(thread));
    return { ...chat, threadId, since: chat.since };
  };
  const listedBy = new Map<string, number>();
  for (const chat of chats)
    listedBy.set(chat.environmentId, (listedBy.get(chat.environmentId) ?? 0) + 1);
  return { chats, threadOf, projectTitles, counts, listedBy };
}

/** One open chat as plain data. */
export interface HubStatusChat {
  readonly environmentId: string;
  readonly machine: string;
  readonly threadId: string;
  readonly title: string;
  readonly app: string | null;
  readonly needsYou: boolean;
  readonly working: boolean;
  readonly branch: string | null;
  readonly worktree: string | null;
  readonly pullRequests: ReadonlyArray<string>;
  readonly since: string | null;
}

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
  readonly reports: ReadonlyArray<ChatsReport>;
}): {
  readonly at: string;
  readonly rows: ReadonlyArray<HubStatusRow>;
  /** The chats the Board lists, with the app each belongs to: what a repo's reconcile reads. */
  readonly chats: ReadonlyArray<HubStatusChat>;
  readonly machines: ReadonlyArray<{
    readonly machine: string;
    readonly at: string;
    readonly online: boolean;
    readonly error: string | null;
    /** Chats it sent, those the rules could read, and those the Board would list now. */
    readonly chats: {
      readonly sent: number;
      readonly read: number;
      readonly listed: number;
      /** The first reason a chat couldn't be read, if any. */
      readonly problem: string | null;
    };
  }>;
} {
  // The rules build Board links from the page's address; outside a browser, lend them the hub's.
  if (typeof window === "undefined") {
    Object.assign(globalThis, { window: { location: { origin: input.origin } } });
  }
  const items = input.desk.items;
  const notes = parseDeskNotes(input.notesDocument);
  const { chats, threadOf, projectTitles, counts, listedBy } = reportedChats(
    input.reports,
    input.nowMs,
  );
  // A repo belongs to the app that owns most of its items, as on the Board.
  const repoCounts = new Map<string, Map<string, number>>();
  for (const entry of items) {
    if (!entry.repo || !entry.app) continue;
    const repo = entry.repo.split("/").pop() ?? entry.repo;
    const byApp = repoCounts.get(repo) ?? new Map<string, number>();
    byApp.set(entry.app, (byApp.get(entry.app) ?? 0) + 1);
    repoCounts.set(repo, byApp);
  }
  const appOf = (chat: CardChatState) => {
    const repo = chat.projectKey ? projectTitles.get(chat.projectKey)?.split("/").pop() : null;
    if (!repo) return null;
    const byApp = repoCounts.get(repo);
    return byApp ? ([...byApp].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? repo) : repo;
  };
  const isShippedUrl = (url: string) => {
    const item = items.find((entry) => entry.url === url);
    return item !== undefined && isShipped(item);
  };
  const { entries } = buildNowEntries(
    {
      nowMs: input.nowMs,
      sheets: input.sheets,
      chats,
      threadOf,
      waiting: waitingOnYou(items),
      prs: collectPrs(items, chats),
      appOf,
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
    chats: chats.map((chat) => ({
      environmentId: chat.environmentId,
      machine:
        input.reports.find((report) => report.environmentId === chat.environmentId)?.machine ??
        chat.environmentId,
      threadId: chat.threadId,
      title: chat.title,
      app: appOf(chat),
      needsYou: chat.needsYou,
      working: chat.working,
      branch: chat.branch,
      worktree: chat.worktree,
      pullRequests: chat.pullRequests.map((pr) => pr.url),
      since: chat.since,
    })),
    machines: input.reports.map((report) => ({
      machine: report.machine,
      at: report.at,
      online: input.nowMs - Date.parse(report.at) <= OFFLINE_MS,
      error: report.error ?? null,
      chats: {
        ...(counts.get(report.environmentId) ?? {
          sent: report.threads.length,
          read: 0,
          problem: null,
        }),
        listed: listedBy.get(report.environmentId) ?? 0,
      },
    })),
  };
}
