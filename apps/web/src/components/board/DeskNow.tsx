import { Fragment, type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { Schema } from "effect";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useQuietThreadShells } from "../../state/entities";
import { cn } from "../../lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { askVerb, type CardChatState } from "./boardCards.logic";
import { chatTitle, type DeskItem, deskRef, deskTitle } from "./desk.logic";
import { isDependencyUpdate, type DeskPr } from "./deskPrs.logic";
import { decidePageUrl, doPageUrl, mergePageUrl } from "./deskChat.logic";
import { DeskHeading } from "./DeskParts";
import {
  closeSheet,
  completeSheetAsk,
  itemForSheet,
  type SheetSummary,
  sheetsTestingPr,
  sheetTurn,
  testPageUrl,
  uncheckedRows,
  useHubSheets,
} from "./deskSheets";
import {
  chatFocus,
  chatRoleOf,
  type DeskNotes,
  type PlannerDecision,
  openHotNotes,
  type PlannerTodo,
  pushedUntil,
} from "./deskNotes.logic";
import {
  AppDot,
  appColor,
  type DeskLevel,
  deskLevel,
  itemLevel,
  LevelMark,
  VerbChip,
} from "./deskLevels";
import { arrivals, backAgain, stamp } from "./deskFocus.logic";
import { resolveFleetBoardCard } from "./fleetBoard.logic";
import { hotAsk } from "./DeskInbox";
import { saveInboxNote } from "./deskNotesStore";
import { useSendToChat } from "./deskSend";
import { awaitedPr } from "./deskStage.logic";
import {
  BEHIND_GROUPS,
  type BehindGroup,
  behindGroup,
  chatWait,
  lastMove,
  quietTooLong,
  HOT_STUCK_MS,
  KEEP_OR_CLOSE_MS,
  parkedOn,
} from "./nowGroups.logic";
import { isStaleAsk, shippedFocus, WRAP_ASKED } from "./wrapUp.logic";

/** A sheet nobody touched or asked about for this long waits in "Older sheets", not the queue. */
const FRESH_SHEET_DAYS = 3;
const DAY_MS = 86_400_000;
const TIMES = Schema.Record(Schema.String, Schema.Number);
const NO_TIMES: Record<string, number> = {};

/** Test sheets not finished clean and not closed, newest first: none drops off by age. */
function sheetsToTest(all: ReadonlyArray<SheetSummary>): SheetSummary[] {
  return all
    .filter((sheet) => !sheet.closedAt && sheetTurn(sheet) !== "clean")
    .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

function ago(nowMs: number, iso: string | null | undefined): string {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (Number.isNaN(minutes)) return "";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** A chat's `next` line that hands the turn to Rigo: "Rigo: test bid intake on its sheet". */
const RIGO_NEXT = /^\s*(?:rigo|you)\s*[:\-–—]\s*/i;

const PR_LABEL = {
  ready: { label: "Merge", tone: "success" },
  landed: { label: "Close", tone: "secondary" },
  fix: { label: "Send back", tone: "error" },
} as const;

type Tone = "success" | "error" | "warning" | "info" | "outline" | "secondary";
export type Lane = "working" | "review" | "test" | "merge";

export interface Entry {
  readonly key: string;
  readonly lane: Lane;
  readonly app: string;
  /** The verb: what Rigo does here (Test, Decide, Do…), or the state of agents' work. */
  readonly badge: string;
  readonly tone: Tone;
  readonly title: string;
  readonly meta: string;
  /** What's asked of Rigo, in a line: the planner's to-do or the chat's hand-off. */
  readonly ask?: string;
  /** True when Rigo is the one holding it up; everything else is agents' or finished. */
  readonly mine: boolean;
  /** About how long it takes him, when that's known. */
  readonly minutes?: number;
  /** How long it has waited on him. */
  readonly waiting?: string;
  /** Since when it has waited on him (ISO), for Oldest first. */
  readonly since?: string | null;
  /** The planner to-do behind the row, for Done and "give it to an agent". */
  readonly todo?: PlannerTodo;
  /** Groups rows that aren't Rigo's: agents working, finished turns, older sheets. */
  readonly fold?: "agents" | "release" | "deploy";
  /** The priority (P0–P3) of the item behind the row, when there is one. */
  readonly priority?: string | null;
  /** The area ("<App> · <feature>") of the item behind the row, for stars. */
  readonly feature?: string | null;
  /** The kind of chat or work behind the row: planner, story, helper or quick fix. */
  readonly level?: DeskLevel | null;
  /** The stage screen's own address, for Open ↗ in a new tab. */
  readonly href?: string;
  /** One-click moves in the Quick view besides Open (Nudge, Close the sheet…). */
  readonly actions?: ReadonlyArray<{ readonly label: string; readonly run: () => void }>;
  /** The latest sign of life behind a row that isn't his: the chat's last word, a merge. */
  readonly moved?: { readonly at: string | null; readonly text: string } | null;
  /** The chat holding a row that isn't his, to nudge when it goes quiet. */
  readonly chatId?: string | null;
  readonly onClick: () => void;
}

const OTHER = "Other";

/** Where a message goes: a chat on the Board, or one known only by its ids. */
interface ChatTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}
/** Queue order: finishing what's half done first, then quick calls, then longer work. */
const VERB_ORDER: Record<string, number> = {
  Hot: -1,
  Retest: 0,
  Stuck: 1,
  Ready: 1,
  Answer: 1,
  Approve: 1,
  "Needs you": 1,
  "Review plan": 1,
  Paused: 1,
  Failed: 1,
  Decide: 2,
  Merge: 3,
  "Send back": 3,
  Close: 3,
  Blocked: 4,
  Review: 4,
  Read: 5,
  Test: 6,
  "Keep?": 6,
  Do: 7,
};

/** What the Now tab lists: the chats, items, sheets and PRs to act on, and the version bumps left out. */
export interface NowInput {
  readonly nowMs: number;
  readonly chats: ReadonlyArray<CardChatState>;
  readonly waiting: ReadonlyArray<DeskItem>;
  readonly prs: ReadonlyArray<DeskPr>;
  readonly appOf: (chat: CardChatState) => string | null;
  readonly apps: ReadonlyArray<string>;
  readonly onOpenChat: (chat: CardChatState) => void;
  readonly onOpenItem: (item: DeskItem) => void;
  readonly onOpenPr: (pr: DeskPr) => void;
  /** A ready PR's Merge page, in place. */
  readonly onOpenMerge?: (pr: DeskPr) => void;
  readonly onOpenSheet: (sheet: SheetSummary) => void;
  /** Starts the triage chat, for a Hot note with no app. */
  readonly onSortInbox?: () => void;
  /** Chats' roles and `next` lines: what tells a finished turn that needs Rigo from one that doesn't. */
  readonly notes?: DeskNotes;
  /** Planners' open questions, each opening its planning session. */
  readonly decisions?: ReadonlyArray<PlannerDecision>;
  readonly onOpenDecision?: (decision: PlannerDecision) => void;
  /** Planners' open lines on Rigo, each opening its planning session. */
  readonly todos?: ReadonlyArray<PlannerTodo>;
  readonly onOpenTodo?: (todo: PlannerTodo) => void;
  /** Pushes a row back until a date (null brings it back); its planner is told. */
  /** Moves a row to the bottom of the queue (true) or back into its order (false). */
  readonly onPushBack?: (entry: Entry, pushed: boolean) => void;
  /** Every Desk item: gives chats, sheets and to-dos their item's priority. */
  readonly items?: ReadonlyArray<DeskItem>;
}

/**
 * Fleet fork: the Now tab. One queue of what only Rigo can move, each row saying what he'll do
 * and about how long it takes; agents' work and finished turns fold away below it.
 */
export function NowView(
  props: NowInput & {
    /** The inbox and pinned chats, above the queue. */
    readonly pinned: ReactNode;
    /** What finished since he last caught up, below the queue. */
    readonly done?: ReactNode;
  },
) {
  const { entries: all, bumps } = useNowEntries(props);
  const [appFilter, setAppFilter] = useLocalStorage("t3-fleet:now-app", ANY, Schema.String);
  const [typeFilter, setTypeFilter] = useLocalStorage("t3-fleet:now-type", ANY, Schema.String);
  // Clicking a row opens its Quick view; Open ↗ goes to the stage screen itself.
  const [quick, setQuick] = useState<Entry | null>(null);
  const entries = all
    .filter((entry) => appFilter === ANY || entry.app === appFilter)
    .filter((entry) => typeFilter === ANY || entry.badge === typeFilter);
  const pushedOf = (entry: Entry) =>
    props.notes ? pushedUntil(props.notes, entry.key, props.nowMs) : null;
  const pushed = entries.filter((entry) => entry.mine && pushedOf(entry));
  // Rows he opened that came back with something new sink below the ones he hasn't seen.
  const [opened, setOpened] = useLocalStorage("t3-fleet:now-opened", NO_TIMES, TIMES);
  const [seen, setSeen] = useLocalStorage("t3-fleet:now-seen", NO_TIMES, TIMES);
  const marks = all
    .filter((entry) => entry.mine)
    .map((entry) => ({
      key: entry.key,
      sinceMs: entry.since ? Date.parse(entry.since) || null : null,
    }));
  const back = backAgain(marks, opened);
  const arrived = arrivals(marks, seen, back);
  const titleOf = (key: string) => all.find((entry) => entry.key === key)?.title ?? "";
  const announce = arrived.join("\n");
  const tell = useEffectEvent((announce: string) => {
    const keys = announce.split("\n");
    const firstLook = Object.keys(seen).length === 0;
    setSeen(
      stamp(
        seen,
        marks.map((mark) => mark.key),
        Date.now(),
      ),
    );
    if (firstLook) return;
    const backCount = keys.filter((key) => back[key] !== undefined).length;
    toastManager.add({
      type: "info",
      title:
        backCount === keys.length
          ? `${keys.length} back on your queue`
          : `${keys.length} new on your queue`,
      description: keys
        .slice(0, 3)
        .map((key) => `${back[key] !== undefined ? "Back: " : ""}${titleOf(key)}`)
        .concat(keys.length > 3 ? [`+${keys.length - 3} more`] : [])
        .join(" · "),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells Rigo in a toast what reached his queue since he last saw it
  useEffect(() => {
    if (announce !== "") tell(announce);
  }, [announce]);
  const open = (entry: Entry) => {
    setOpened(stamp(opened, [entry.key], props.nowMs));
    entry.onClick();
  };
  // Always oldest first (Rigo, 2026-11-28); Later moves a row to the bottom.
  // Hot notes always lead; the rest oldest first.
  const ordered = oldestFirst(entries.filter((entry) => entry.mine)).toSorted(
    (a, b) => Number(b.badge === "Hot") - Number(a.badge === "Hot"),
  );
  const queue = [
    ...ordered.filter((entry) => !pushedOf(entry)),
    ...ordered.filter((entry) => pushedOf(entry)),
  ];
  const agents = entries.filter((entry) => entry.fold === "agents" || entry.fold === "deploy");
  const behind = new Map<BehindGroup, Entry[]>();
  for (const entry of agents) {
    const group = behindGroup(entry);
    behind.set(group, [...(behind.get(group) ?? []), entry]);
  }
  const showGroup = (group: BehindGroup) => {
    const fold = document.getElementById(`now-behind-${group}`);
    if (fold instanceof HTMLDetailsElement) fold.open = true;
    fold?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const release = entries.filter((entry) => entry.fold === "release");
  const mineAll = all.filter((entry) => entry.mine);

  const appChoices = [...new Set(mineAll.map((entry) => entry.app))].toSorted((x, y) =>
    x === OTHER ? 1 : y === OTHER ? -1 : x.localeCompare(y),
  );
  const typeChoices = [...new Set(mineAll.map((entry) => entry.badge))].toSorted();
  const minutes = queue
    .filter((entry) => !pushedOf(entry))
    .reduce((sum, entry) => sum + (entry.minutes ?? 0), 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3 pb-6 scrollbar-gutter-both">
      {props.pinned}
      <section aria-label="Your queue" className="mx-auto flex w-full max-w-4xl flex-col gap-2">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold">
            {queue.length === 0
              ? "Nothing waits on you"
              : `Your queue · ${queue.length - pushed.length}${minutes > 0 ? ` · about ${minutes} min` : ""}${pushed.length > 0 ? ` · ${pushed.length} later` : ""}`}
          </h2>
          <span className="text-xs text-muted-foreground">
            {queue.length > 0 ? "Work it top to bottom." : ""}
            {bumps > 0 ? ` ${bumps} version bumps not shown.` : ""}
          </span>
        </header>
        <nav
          aria-label="Behind the scenes"
          className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-muted-foreground"
        >
          <span>Behind the scenes:</span>
          {BEHIND_GROUPS.map(({ group, label }) => {
            const count = behind.get(group)?.length ?? 0;
            return (
              <Button
                key={group}
                size="xs"
                variant="ghost"
                disabled={count === 0}
                onClick={() => showGroup(group)}
              >
                {count} {label.toLowerCase()}
              </Button>
            );
          })}
        </nav>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="now-app" className="text-muted-foreground">
            App
          </label>
          <select
            id="now-app"
            value={appFilter}
            onChange={(event) => setAppFilter(event.target.value)}
            className="h-7 rounded-md border border-border bg-background px-1.5"
          >
            <option value={ANY}>All apps</option>
            {appChoices.map((app) => (
              <option key={app} value={app}>
                {app}
              </option>
            ))}
          </select>
          <label htmlFor="now-type" className="text-muted-foreground">
            Type
          </label>
          <select
            id="now-type"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            className="h-7 rounded-md border border-border bg-background px-1.5"
          >
            <option value={ANY}>All types</option>
            {typeChoices.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          <span className="text-muted-foreground">Oldest first · Later moves a row down</span>
        </div>
        {queue.length > 0 ? (
          <ul className="flex flex-col gap-1.5">
            {queue.map((entry, index) => {
              const previous = queue[index - 1];
              const isPushed = pushedOf(entry) !== null;
              const rowGroup = (row: Entry | undefined) =>
                row && pushedOf(row) !== null ? "Later · not now" : null;
              const group = rowGroup(entry);
              const startsGroup = group !== null && group !== rowGroup(previous);
              return (
                <Fragment key={entry.key}>
                  {startsGroup ? (
                    <li className="pt-2 first:pt-0">
                      <DeskHeading>{group}</DeskHeading>
                    </li>
                  ) : null}
                  <QueueRow
                    entry={entry}
                    number={index + 1}
                    chats={props.chats}
                    onPushBack={props.onPushBack}
                    pushed={isPushed}
                    onOpen={() => setQuick(entry)}
                  />
                </Fragment>
              );
            })}
          </ul>
        ) : null}
        <Fold
          label={`Your release list · ${release.length}`}
          hint="Ready PRs you said merge when you next release. Open one to Release now."
          entries={release}
        />
        {BEHIND_GROUPS.map(({ group, label, hint }) => (
          <Fold
            key={group}
            id={`now-behind-${group}`}
            label={`${label} · ${behind.get(group)?.length ?? 0}`}
            hint={hint}
            nowMs={props.nowMs}
            entries={(behind.get(group) ?? []).toSorted(
              (a, b) => (Date.parse(b.moved?.at ?? "") || 0) - (Date.parse(a.moved?.at ?? "") || 0),
            )}
          />
        ))}
        {props.done}
      </section>
      <NowQuickView
        entry={quick}
        onClose={() => setQuick(null)}
        onOpen={(entry) => {
          setQuick(null);
          open(entry);
        }}
        onLater={
          props.onPushBack
            ? (entry) => {
                setQuick(null);
                props.onPushBack?.(entry, true);
              }
            : undefined
        }
      />
    </div>
  );
}

const ANY = "Any";

const sinceMs = (entry: Entry) => (entry.since ? Date.parse(entry.since) || Infinity : Infinity);

/** First in, first out: what has waited on him longest comes first; rows with no date go last. */
function oldestFirst(list: ReadonlyArray<Entry>): Entry[] {
  return list.toSorted((a, b) => sinceMs(a) - sinceMs(b));
}

function QueueRow(props: {
  readonly entry: Entry;
  readonly chats: ReadonlyArray<CardChatState>;
  readonly onPushBack?: ((entry: Entry, pushed: boolean) => void) | undefined;
  /** It's pushed back: shown at the bottom, dimmed, with Move up. */
  readonly pushed?: boolean;
  /** Its place in the queue, 1–x, so he can refer to it. */
  readonly number?: number;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { entry } = props;
  const meta = [
    entry.priority ?? null,
    entry.meta,
    entry.waiting ? `waiting ${entry.waiting}` : null,
    entry.minutes ? `~${entry.minutes} min` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-md border border-s-4 border-border bg-card px-3 py-2",
        props.pushed && "opacity-60",
      )}
      style={{ borderInlineStartColor: appColor(entry.app === OTHER ? null : entry.app) }}
    >
      <button
        type="button"
        onClick={props.onOpen ?? entry.onClick}
        className="flex min-w-0 flex-[1_1_20rem] cursor-pointer items-start gap-2 text-left"
      >
        {props.number ? (
          <span className="mt-0.5 w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-muted-foreground">
            {props.number}
          </span>
        ) : null}
        <VerbChip verb={entry.badge} className="mt-0.5" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium">{entry.title}</span>
          {entry.ask ? (
            <span className="line-clamp-2 text-xs text-muted-foreground">{entry.ask}</span>
          ) : null}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
            {entry.level ? <LevelMark level={entry.level} short /> : null}
            {entry.app === OTHER ? null : (
              <span className="inline-flex items-center gap-1">
                <AppDot app={entry.app} />
                {entry.app}
              </span>
            )}
            {meta ? <span>{meta}</span> : null}
          </span>
        </span>
      </button>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {props.onPushBack ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => props.onPushBack?.(entry, !props.pushed)}
          >
            {props.pushed ? "Move up" : "Later"}
          </Button>
        ) : null}
        {entry.href ? (
          <Button
            size="xs"
            variant="default"
            render={<a href={entry.href} target="_blank" rel="noreferrer" />}
          >
            Open ↗
          </Button>
        ) : (
          <Button size="xs" variant="default" onClick={entry.onClick}>
            Open
          </Button>
        )}
      </span>
    </li>
  );
}

function Fold(props: {
  readonly id?: string;
  readonly label: string;
  readonly hint: string;
  readonly entries: ReadonlyArray<Entry>;
  /** Set to show each row's latest move under it. */
  readonly nowMs?: number;
}) {
  if (props.entries.length === 0) return null;
  return (
    <details
      id={props.id}
      className="scroll-mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2">
        <span aria-hidden className="text-xs text-muted-foreground">
          ▸
        </span>
        <DeskHeading>{props.label}</DeskHeading>
        <span className="text-2xs text-muted-foreground">{props.hint}</span>
      </summary>
      <ul className="mt-2 flex flex-col gap-1">
        {props.entries.map((entry) => (
          <li key={entry.key}>
            <button
              type="button"
              onClick={entry.onClick}
              className="flex w-full min-w-0 cursor-pointer items-baseline gap-2 text-left text-sm hover:underline"
            >
              <Badge variant={entry.tone} size="sm" className="shrink-0">
                {entry.badge}
              </Badge>
              <span className="min-w-0 truncate">{entry.title}</span>
              <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                {[entry.app === OTHER ? null : entry.app, entry.ask ?? entry.meta]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
            {props.nowMs !== undefined && entry.moved && !entry.ask?.includes(entry.moved.text) ? (
              <p className="truncate ps-2 text-2xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {entry.moved.at
                    ? `Last move ${ago(props.nowMs, entry.moved.at)} ago`
                    : "Last move"}
                </span>
                : {entry.moved.text}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Every row the Now tab shows, across apps, with the version bumps it leaves out. */
export function useNowEntries(props: NowInput): {
  readonly entries: ReadonlyArray<Entry>;
  readonly bumps: number;
} {
  const allSheets = useHubSheets();
  const sheets = sheetsToTest(allSheets);
  const sendToChat = useSendToChat();
  // Every chat this device knows, including ones the Board lists under their parent.
  const shells = useQuietThreadShells();
  const say = (chat: ChatTarget, text: string, done: string) =>
    void sendToChat(chat, text).then((ok) =>
      toastManager.add(
        ok
          ? { type: "success", title: done }
          : { type: "error", title: "Couldn't send it", description: chatTitle(chat.title) },
      ),
    );
  // The chat that published a sheet. It may not be on the Board's list (a delegated story chat
  // shown under its planner, or a settled one): then it's still there, just not watched here.
  const sheetChat = (sheet: SheetSummary) => chatById(sheet.thread?.threadId ?? null);
  const chatById = (
    threadId: string | null,
  ): {
    readonly chat: CardChatState | null;
    readonly target: ChatTarget | null;
    readonly state: { working: boolean; needsYou: boolean; since: string | null } | null;
  } => {
    if (!threadId) return { chat: null, target: null, state: null };
    const chat = props.chats.find((entry) => entry.threadId === threadId) ?? null;
    if (chat) return { chat, target: chat, state: chat };
    const shell = shells.find((thread) => thread.id === threadId);
    if (!shell) return { chat: null, target: null, state: null };
    const card = resolveFleetBoardCard(shell);
    return {
      chat: null,
      target: { environmentId: shell.environmentId, threadId, title: shell.title },
      state: {
        working: card.tone === "working",
        needsYou: card.column === "needs",
        since: card.since ?? shell.updatedAt ?? null,
      },
    };
  };
  const plannerOf = (app: string) =>
    props.chats.find(
      (chat) => props.notes?.work[chat.threadId]?.role === "planner" && appOfChat(chat) === app,
    ) ?? null;
  // A stuck hand-off's moves: nudge the chat, give it to the app's planner, or close the sheet.
  const stuckActions = (input: {
    readonly chat: ChatTarget | null;
    readonly app: string;
    readonly nudge: string;
    readonly handOff: string;
    readonly sheetId?: string;
  }): NonNullable<Entry["actions"]> => {
    const planner = plannerOf(input.app);
    return [
      ...(input.chat
        ? [
            {
              label: "Nudge the chat",
              run: () => input.chat && say(input.chat, input.nudge, "Nudged"),
            },
          ]
        : []),
      ...(planner && planner.threadId !== input.chat?.threadId
        ? [
            {
              label: "Give it to the planner",
              run: () => say(planner, input.handOff, "Given to the planner"),
            },
          ]
        : []),
      ...(input.sheetId
        ? [
            {
              label: "Close the sheet",
              run: () => {
                const id = input.sheetId ?? "";
                void closeSheet(id, true).then((ok) =>
                  toastManager.add(
                    ok
                      ? { type: "success", title: "Sheet closed" }
                      : { type: "error", title: "Couldn't close the sheet" },
                  ),
                );
              },
            },
          ]
        : []),
    ];
  };
  const work = props.notes?.work ?? {};
  const appOfChat = (chat: CardChatState) => props.appOf(chat) ?? OTHER;
  const levelOfChat = (chat: CardChatState): DeskLevel | null =>
    props.notes
      ? deskLevel(
          chatRoleOf(props.notes, chat),
          itemByUrl.get(chatFocus(props.notes, chat.threadId) ?? "") ?? null,
        )
      : null;
  const itemByUrl = new Map(
    (props.items ?? []).flatMap((item) => (item.url ? [[item.url, item] as const] : [])),
  );
  const priorityOfUrl = (url: string | null | undefined) =>
    (url ? itemByUrl.get(url)?.priority : null) ?? null;
  const chatPriority = (chat: CardChatState) =>
    priorityOfUrl(work[chat.threadId]?.items.findLast((span) => span.until === null)?.url);
  const sheetApp = (sheet: SheetSummary) => {
    const chat = props.chats.find((entry) => entry.threadId === sheet.thread?.threadId);
    if (chat) return appOfChat(chat);
    // A chat not on the Board's list (a story chat nested under its planner): the app its notes
    // record, else the app of the item the sheet tests.
    const recorded = sheet.thread ? props.notes?.work[sheet.thread.threadId]?.app : null;
    if (recorded) return recorded;
    const tested = props.notes ? itemForSheet(sheet, props.items ?? [], props.notes)?.app : null;
    if (tested) return tested;
    const title = sheet.title.toLowerCase();
    const named = props.apps.find((app) => title.includes(app.toLowerCase()));
    if (named) return named;
    // A repo named in the title: the app of that repo's items.
    const repoItem = (props.items ?? []).find((item) => {
      const repo = item.repo?.split("/").pop()?.toLowerCase();
      return item.app && repo && title.includes(repo);
    });
    return repoItem?.app ?? OTHER;
  };
  const chatEntry = (
    chat: CardChatState,
    lane: Lane,
    badge: string,
    tone: Tone,
    extra: Partial<Entry> & Pick<Entry, "mine">,
  ): Entry => ({
    key: `chat:${chat.environmentId}:${chat.threadId}`,
    lane,
    app: appOfChat(chat),
    badge,
    tone,
    title: chatTitle(chat.title),
    meta: ago(props.nowMs, chat.since),
    priority: chatPriority(chat),
    level: levelOfChat(chat),
    moved: lastMove(work[chat.threadId]),
    chatId: chat.threadId,
    onClick: () => props.onOpenChat(chat),
    ...extra,
  });
  // An item's latest move: what the chat working on it last said, and its merged pull requests.
  const itemThread = (item: DeskItem) =>
    Object.entries(work).find(([, entry]) =>
      entry.items.some((span) => span.url === item.url && span.until === null),
    )?.[0] ?? null;
  const itemMoved = (item: DeskItem): NonNullable<Entry["moved"]> | null => {
    const thread = itemThread(item);
    const said = thread ? lastMove(work[thread]) : null;
    const merged = item.pullRequests
      .filter((pr) => pr.state.toUpperCase() === "MERGED")
      .map((pr) => `#${pr.number}`);
    const mergedText = merged.length > 0 ? `Merged ${merged.join(", ")}` : null;
    if (!said && !mergedText) return null;
    return {
      at: said?.at ?? null,
      text: [said?.text, mergedText].filter(Boolean).join(" · "),
    };
  };
  // A planner's to-do that points at a test sheet is the same work as the sheet's card: it shows
  // once, as the sheet with the ask on it, and opens where it's done.
  const sheetOf = (todo: PlannerTodo) =>
    allSheets.find((sheet) =>
      [...(todo.line.links ?? []), todo.line.how ?? "", todo.line.text].some((text) =>
        text.includes(sheet.id),
      ),
    ) ?? null;
  const asksBySheet = new Map<string, string[]>();
  const appBySheet = new Map<string, string>();
  const folded = new Set<PlannerTodo>();
  // A to-do about a sheet that's finished is likely done: say so instead of asking again.
  const finished = new Set<PlannerTodo>();
  for (const todo of props.todos ?? []) {
    const sheet = sheetOf(todo);
    if (!sheet) continue;
    if (uncheckedRows(sheet.counts) === 0) {
      finished.add(todo);
      continue;
    }
    if (!sheets.some((entry) => entry.id === sheet.id)) continue;
    asksBySheet.set(sheet.id, [...(asksBySheet.get(sheet.id) ?? []), todo.line.text]);
    if (todo.app) appBySheet.set(sheet.id, todo.app);
    folded.add(todo);
  }
  // A PR and its test sheet are one piece of work: Merge waits for the sheet, and a sheet whose PR
  // is being sent back waits for the fix.
  const prRef = (pr: DeskPr) => `${pr.repo.split("/").pop()}#${pr.number}`;
  const openPrs = props.prs.filter(
    (pr) => (pr.stage === "ready" || pr.stage === "fix") && !isDependencyUpdate(pr),
  );
  const prsBySheet = new Map<string, DeskPr[]>();
  const sheetsByPr = new Map<string, SheetSummary[]>();
  for (const pr of openPrs) {
    const tested = sheetsTestingPr(sheets, pr, sheetApp);
    sheetsByPr.set(pr.url, tested);
    for (const sheet of tested) prsBySheet.set(sheet.id, [...(prsBySheet.get(sheet.id) ?? []), pr]);
  }
  // Hot notes: at the top until handled, saying who has each and whether it's moving.
  const hot = (props.notes ? openHotNotes(props.notes) : []).map((note): Entry => {
    const mark = note.hot ?? { at: note.createdAt, to: null, doneAt: null, what: null };
    const { chat, target, state } = chatById(mark.to);
    const wait = chatWait(
      state ?? (mark.to ? { working: false, needsYou: false, since: null } : null),
      mark.at,
      props.nowMs,
      HOT_STUCK_MS,
    );
    const who = target ? chatTitle(target.title) : "its planner";
    const quiet =
      wait.quietMs !== null
        ? ago(props.nowMs, new Date(props.nowMs - wait.quietMs).toISOString())
        : "";
    const app = note.app ?? OTHER;
    const planner = !mark.to && note.app ? plannerOf(note.app) : null;
    const done = () =>
      saveInboxNote({
        ...note,
        state: note.state === "new" || note.state === "proposed" ? "filed" : note.state,
        result: note.result ?? { url: null, label: "Hot: done" },
        updatedAt: new Date().toISOString(),
        hot: { ...mark, doneAt: new Date().toISOString(), what: "Marked done by Rigo" },
      });
    return {
      key: `hot:${note.id}`,
      lane: "review",
      app,
      badge: "Hot",
      tone: "error",
      title:
        note.text
          .replace(/!\[[^\]]*\]\([^)]*\)/g, "[picture]")
          .split("\n")[0]
          ?.slice(0, 140) ?? "",
      meta: [note.who, note.source].filter(Boolean).join(" · "),
      ask: !mark.to
        ? planner
          ? `Not sent yet: send it to ${chatTitle(planner.title)}`
          : "No planner has it yet: sort it with triage now"
        : wait.status === "working"
          ? `${who} is on it`
          : wait.status === "stuck"
            ? `${who} has been quiet ${quiet}: nudge it, or mark it done`
            : `${who} has it · quiet ${quiet}`,
      mine: true,
      minutes: 1,
      waiting: ago(props.nowMs, mark.at),
      since: mark.at,
      onClick: () => (chat ? props.onOpenChat(chat) : undefined),
      actions: [
        ...(target && mark.to
          ? [{ label: "Nudge the planner", run: () => say(target, hotAsk(note), "Nudged") }]
          : []),
        ...(planner
          ? [
              {
                label: `Send to ${chatTitle(planner.title)}`,
                run: () => {
                  saveInboxNote({
                    ...note,
                    state: "planner",
                    result: { url: null, label: `Hot: sent to ${chatTitle(planner.title)}` },
                    updatedAt: new Date().toISOString(),
                    hot: { ...mark, to: planner.threadId },
                  });
                  say(planner, hotAsk(note), "Sent to the planner");
                },
              },
            ]
          : []),
        ...(!mark.to && !planner && props.onSortInbox
          ? [{ label: "Sort it with triage now", run: props.onSortInbox }]
          : []),
        { label: "Mark done", run: done },
      ],
    };
  });
  const entries: Entry[] = [
    ...hot,
    ...props.chats
      .filter((chat) => chat.working)
      .map((chat) =>
        chatEntry(chat, "working", "Working", "info", {
          mine: false,
          fold: "agents",
          ...(work[chat.threadId]?.next ? { ask: work[chat.threadId]?.next ?? "" } : {}),
        }),
      ),
    ...props.chats
      .filter(
        (chat) =>
          chat.needsYou &&
          !(props.notes && props.items && isStaleAsk(chat, props.notes, props.items)),
      )
      .map((chat) => {
        const waited = { waiting: ago(props.nowMs, chat.since), since: chat.since };
        // Stopped, not asking: one click tells it to carry on.
        if (chat.asking === "limit" || chat.asking === "failed")
          return chatEntry(chat, "review", askVerb(chat.asking), "warning", {
            mine: true,
            minutes: 1,
            ...waited,
            ask:
              chat.asking === "limit"
                ? "It stopped at the usage limit. Nothing to answer: Continue once the limit resets."
                : "Its last turn failed. Nothing to answer: Retry it.",
            actions: [
              chat.asking === "limit"
                ? {
                    label: "Continue",
                    run: () => say(chat, "Continue where you left off.", "Sent"),
                  }
                : {
                    label: "Retry",
                    run: () =>
                      say(
                        chat,
                        "Your last turn failed. Retry it, or tell me in one line what's blocking you.",
                        "Sent",
                      ),
                  },
            ],
          });
        return chatEntry(chat, "review", askVerb(chat.asking), "warning", {
          mine: true,
          minutes: 2,
          ...waited,
        });
      }),
    // A finished turn is Rigo's only when the chat handed it to him ("next: Rigo: …"); otherwise
    // it's news, folded with the agents' work, its next step in view so there's no need to open it.
    ...props.chats
      .filter((chat) => !chat.needsYou && !chat.working && chat.column === "done")
      .map((chat) => {
        const next = work[chat.threadId]?.next ?? null;
        const planner = work[chat.threadId]?.role === "planner";
        // Its item shipped: whatever it last asked of Rigo is stale, and it wraps up on its own.
        const shipped =
          !planner && props.notes && props.items
            ? shippedFocus(props.notes, chat.threadId, props.items)
            : null;
        if (shipped)
          return chatEntry(chat, "review", "Merged", "secondary", {
            mine: false,
            fold: "agents",
            ask: `${deskRef(shipped) ?? "Its item"} shipped: ${next?.startsWith(WRAP_ASKED) ? "wrapping up" : "wrap-up next"}`,
          });
        return next && RIGO_NEXT.test(next) && !planner
          ? // A mockup review round is his until the Review page exists; tests, merges and Do steps
            // reach him as their own rows, so any other report is news under Agents on it.
            /^review\b/i.test(next.replace(RIGO_NEXT, ""))
            ? chatEntry(chat, "review", "Review", "success", {
                mine: true,
                ask: next.replace(RIGO_NEXT, ""),
                minutes: 5,
                waiting: ago(props.nowMs, chat.since),
                since: chat.since,
              })
            : chatEntry(chat, "review", "Read", "success", {
                mine: false,
                fold: "agents",
                ask: next.replace(RIGO_NEXT, ""),
              })
          : (() => {
              // Parked until another item ships: once it has, the chat can carry on.
              const app = appOfChat(chat);
              const done = parkedOn(next ?? "")
                .map((number) =>
                  (props.items ?? []).find(
                    (item) => item.number === number && (item.app === app || app === OTHER),
                  ),
                )
                .find((item) => item && item.state !== "open" && item.state !== "draft");
              if (next && done)
                return chatEntry(chat, "review", "Ready", "success", {
                  mine: true,
                  minutes: 1,
                  ask: `It waited for ${deskRef(done) ?? "an item"}, which is done: tell it to carry on`,
                  waiting: ago(props.nowMs, done.closedAt),
                  since: done.closedAt,
                  actions: [
                    {
                      label: "Tell it to carry on",
                      run: () =>
                        say(
                          chat,
                          `${deskRef(done) ?? "What you parked for"} is done (${done.title}). Carry on with: ${next}`,
                          "Sent",
                        ),
                    },
                  ],
                });
              return chatEntry(chat, "review", "Finished", "secondary", {
                mine: false,
                fold: "agents",
                ask: next
                  ? `${next} · quiet ${ago(props.nowMs, chat.since)}`
                  : planner
                    ? "planner: its asks are on your queue"
                    : "nothing asked",
              });
            })();
      }),
    // A blocked item is Rigo's to unblock. One "In Review" with an open PR is really that PR:
    // shown once as its Merge row when it's ready, otherwise folded with what it waits on.
    ...props.waiting.flatMap((item): Entry[] => {
      const base = {
        key: `item:${item.itemId}`,
        lane: "review" as const,
        app: item.app ?? OTHER,
        title: deskTitle(item),
        meta: deskRef(item) ?? "",
        priority: item.priority,
        feature: item.feature,
        level: itemLevel(item),
        moved: itemMoved(item),
        chatId: itemThread(item),
        onClick: () => props.onOpenItem(item),
      };
      if (item.lane === "Blocked")
        return [
          {
            ...base,
            badge: "Blocked",
            tone: "error",
            mine: false,
            fold: "agents",
            ask: "Its planner turns what it needs from you into a Decide or Do",
          },
        ];
      const urls = new Set(item.pullRequests.map((pr) => pr.url));
      const prs = props.prs.filter((pr) => urls.has(pr.url) || pr.item?.itemId === item.itemId);
      if (prs.some((pr) => pr.stage === "ready" || pr.stage === "fix" || pr.stage === "landed"))
        return [];
      const why = prs.flatMap((pr) => pr.reasons).join(", ");
      return [
        {
          ...base,
          badge: "In review",
          tone: "secondary",
          mine: false,
          fold: "agents",
          ask: why ? `PR waiting: ${why}` : "PR not seen yet",
        },
      ];
    }),
    ...sheets.map((sheet): Entry => {
      const { total, pass, fail, skip, blocked } = sheet.counts;
      const retest = sheet.counts.retest ?? 0;
      const left = uncheckedRows(sheet.counts);
      const noted = sheet.counts.noted ?? 0;
      const asks = asksBySheet.get(sheet.id) ?? [];
      const fresh = props.nowMs - Date.parse(sheet.updatedAt) < FRESH_SHEET_DAYS * DAY_MS;
      const turn = sheetTurn(sheet);
      const prs = prsBySheet.get(sheet.id) ?? [];
      const fixing = prs.find((pr) => pr.stage === "fix");
      const merging = prs.find((pr) => pr.stage === "ready");
      const sheetItem = props.notes ? itemForSheet(sheet, props.items ?? [], props.notes) : null;
      const common = {
        key: `sheet:${sheet.id}`,
        level: "lead" as const,
        lane: "test" as const,
        app: appBySheet.get(sheet.id) ?? sheetApp(sheet),
        title: sheet.title,
        meta: `${pass + fail + skip + blocked + noted} of ${total} answered`,
        priority: sheetItem?.priority ?? null,
        moved: sheet.thread ? lastMove(work[sheet.thread.threadId]) : null,
        chatId: sheet.thread?.threadId ?? null,
        href: testPageUrl(sheet.id),
        onClick: () => props.onOpenSheet(sheet),
      };
      // Submitted: the chat has his results and notes; it comes back as re-tests when fixed. A
      // chat that stopped without re-publishing, or never picked them up, is stuck: his to move.
      // The chat handed the turn back ("waiting on Rigo's merge"): nothing waits on the chat. With
      // checks left they're his to finish (below); with none, its word is news.
      const next = sheet.thread ? props.notes?.work[sheet.thread.threadId]?.next : null;
      const handedBack =
        turn === "agent" && next && (RIGO_NEXT.test(next) || /\bwaiting on rigo\b/i.test(next))
          ? next
          : null;
      if (turn === "agent" && !(handedBack && left > 0)) {
        const { target, state } = sheetChat(sheet);
        if (handedBack)
          return {
            ...common,
            badge: "Read",
            tone: "secondary",
            ask: `Its chat says: ${handedBack.replace(RIGO_NEXT, "")}`,
            mine: false,
            fold: "agents",
          };
        // Its thread id but no chat on this device (another machine): only the time counts.
        const wait = chatWait(
          state ??
            (sheet.thread
              ? { working: false, needsYou: false, since: sheet.submittedAt ?? null }
              : null),
          sheet.submittedAt,
          props.nowMs,
        );
        const sent = ago(props.nowMs, sheet.submittedAt);
        const what = fail + noted > 0 ? "notes" : "results";
        const who = target ? chatTitle(target.title) : sheet.thread ? "its chat" : null;
        if (wait.status === "stuck")
          return {
            ...common,
            badge: "Stuck",
            tone: "error",
            ask: who
              ? `${who} has your ${what} from ${sent} ago and hasn't re-published`
              : `No chat has your ${what} from ${sent} ago`,
            mine: true,
            minutes: 1,
            waiting: sent,
            since: sheet.submittedAt ?? sheet.updatedAt,
            actions: stuckActions({
              chat: target,
              app: common.app,
              nudge: `You have my test results on "${sheet.title}" from ${sent} ago (${testPageUrl(sheet.id)}). Fix what failed and re-publish the sheet for a re-test, or tell me in one line what's blocking you.`,
              handOff: `"${sheet.title}" (${testPageUrl(sheet.id)}) has my test results from ${sent} ago and ${who ? `${who} hasn't re-published` : "no chat has them"}. Give it to a chat to fix and re-publish, or close the sheet if it no longer matters.`,
              sheetId: sheet.id,
            }),
          };
        return {
          ...common,
          badge: "Sent",
          tone: "secondary",
          ask: `Waiting on ${who ?? "its chat"} · ${wait.status === "working" ? `working on your ${what}` : "quiet, not stuck yet"} · you submitted ${sent} ago`,
          mine: false,
          fold: "agents",
        };
      }
      // A Live sheet on production can't be tested before its change is merged and deployed.
      const awaited = awaitedPr(sheet, [
        ...(sheetItem?.pullRequests ?? []),
        ...props.prs
          .filter((pr) => sheetsTestingPr([sheet], pr, sheetApp).length > 0)
          .map((pr) => ({ number: pr.number, url: pr.url, state: pr.draft ? "draft" : "open" })),
      ]);
      if (awaited && retest === 0)
        return {
          ...common,
          badge: "Test",
          tone: "secondary",
          ask: `Comes back when ${/github\.com\/[^/]+\/([^/]+)\//.exec(awaited.url)?.[1] ?? ""}#${awaited.number} is merged and deployed`,
          mine: false,
          fold: "deploy",
        };
      // Its chat is working (on feedback sent from the Test page, say): nothing to test until it's done.
      const busy = props.chats.find(
        (chat) => chat.threadId === sheet.thread?.threadId && (chat.working || chat.needsYou),
      );
      if (busy?.working && retest === 0)
        return {
          ...common,
          badge: "Test",
          tone: "secondary",
          ask: `${chatTitle(busy.title)} is working on it; test when it hands back`,
          mine: false,
          fold: "agents",
        };
      if (fixing && retest === 0)
        return {
          ...common,
          badge: "Test",
          tone: "secondary",
          ask: `Test once ${prRef(fixing)} is fixed (it's on Send back: ${fixing.reasons.join(", ")})`,
          mine: false,
          fold: "agents",
        };
      const then = merging ? `, then Merge ${prRef(merging)}` : "";
      // Untouched for days: still his turn, so it stays on the queue, asking to test or close.
      const untouched = ago(props.nowMs, sheet.updatedAt);
      const stale = retest === 0 && asks.length === 0 && !fresh && turn === "rigo" && !merging;
      // A sheet that doesn't say how to run the app can't be tested: get that first, or close it.
      if (sheet.runnable === false && turn === "rigo" && retest === 0) {
        const { chat: owner, target } = sheetChat(sheet);
        const pageUrl = new URL(`/a/${sheet.id}`, window.location.origin).toString();
        return {
          ...common,
          badge: "Stuck",
          tone: "error",
          ask: `It doesn't give the command that runs the app: ask ${owner ? chatTitle(owner.title) : "its chat"} to add it, or close it`,
          mine: true,
          minutes: 1,
          waiting: untouched,
          since: sheet.updatedAt,
          actions: [
            ...(target
              ? [
                  {
                    label: "Ask the chat to add it",
                    run: () => say(target, completeSheetAsk(pageUrl), "Asked the chat"),
                  },
                ]
              : []),
            ...stuckActions({
              chat: null,
              app: common.app,
              nudge: "",
              handOff: "",
              sheetId: sheet.id,
            }),
          ],
        };
      }
      if (stale) {
        const keep = props.nowMs - Date.parse(sheet.updatedAt) > KEEP_OR_CLOSE_MS;
        return {
          ...common,
          badge: keep ? "Keep?" : "Test",
          tone: "warning",
          ask: `Untouched ${untouched}: ${left} ${left === 1 ? "check" : "checks"} left. Test it, or close it if it no longer matters`,
          mine: true,
          minutes: keep ? 1 : Math.max(2, left),
          waiting: untouched,
          since: sheet.updatedAt,
          actions: stuckActions({
            chat: null,
            app: common.app,
            nudge: "",
            handOff: "",
            sheetId: sheet.id,
          }),
        };
      }
      return {
        ...common,
        badge: retest > 0 ? "Retest" : "Test",
        tone: retest > 0 || fail > 0 ? "error" : "warning",
        ask:
          retest > 0
            ? `${retest} fixed ${retest === 1 ? "check" : "checks"} to re-test${then}`
            : turn === "issues"
              ? `Every check answered: press Submit so the chat gets your ${fail > 0 ? "failures and notes" : "notes"}`
              : asks[0]
                ? `Planner asks: ${asks[0]}${asks.length > 1 ? ` (+${asks.length - 1} more)` : ""}${then}`
                : `${left} ${left === 1 ? "check" : "checks"} left${then}`,
        mine: true,
        minutes: Math.max(2, retest > 0 ? retest : left),
        waiting: ago(props.nowMs, sheet.updatedAt),
        since: sheet.updatedAt,
      } as Entry;
    }),
    ...props.prs
      .filter(
        (pr) =>
          (pr.stage === "ready" || pr.stage === "landed" || pr.stage === "fix") &&
          !isDependencyUpdate(pr),
      )
      // A ready PR whose test sheet is still Rigo's shows once, as that sheet ("…, then Merge").
      .filter(
        (pr) =>
          pr.stage !== "ready" ||
          !(sheetsByPr.get(pr.url) ?? []).some((sheet) => {
            const turn = sheetTurn(sheet);
            return turn === "rigo" || turn === "issues";
          }),
      )
      .map((pr): Entry => {
        const stage = PR_LABEL[pr.stage as keyof typeof PR_LABEL];
        const ref = `${pr.repo.split("/").pop()}#${pr.number}`;
        // GitHub can call a PR ready while its chats are still pushing to it: not Rigo's yet.
        const busy = pr.chats.filter((chat) => chat.working || chat.needsYou);
        // Its test results went back to the chat: Merge waits for the fixes and a re-test.
        const sent =
          pr.stage === "ready" &&
          (sheetsByPr.get(pr.url) ?? []).some((sheet) => sheetTurn(sheet) === "agent");
        if (sent && busy.length === 0)
          return {
            key: `pr:${pr.url}`,
            level: itemLevel(pr.item),
            lane: "merge",
            app: pr.app ?? OTHER,
            badge: "Agents on it",
            tone: "info",
            title: pr.title && pr.title !== ref ? pr.title : (pr.item?.title ?? pr.title),
            meta: ref,
            priority: pr.item?.priority ?? null,
            ask: "Merge after the chat acts on your test results and you re-test",
            mine: false,
            fold: "agents",
            onClick: () => props.onOpenPr(pr),
          };
        const title = pr.title && pr.title !== ref ? pr.title : (pr.item?.title ?? pr.title);
        const lastChat =
          pr.chats.toSorted(
            (a, b) => (Date.parse(b.since ?? "") || 0) - (Date.parse(a.since ?? "") || 0),
          )[0] ?? null;
        const fixer = chatWait(lastChat, null, props.nowMs);
        // He pressed Merge now: merging until GitHub says merged; quiet for an hour, it's stuck.
        const askedAt = props.notes?.releases[pr.url]?.mergeAskedAt ?? null;
        if (askedAt && pr.stage !== "fix") {
          const merging = chatWait(lastChat, askedAt, props.nowMs, 3_600_000);
          const base = {
            key: `pr:${pr.url}`,
            level: itemLevel(pr.item),
            lane: "merge" as const,
            app: pr.app ?? OTHER,
            title,
            meta: ref,
            priority: pr.item?.priority ?? null,
            href: mergePageUrl(pr.url),
            onClick: () => (props.onOpenMerge ?? props.onOpenPr)(pr),
          };
          return merging.status === "stuck"
            ? {
                ...base,
                badge: "Stuck",
                tone: "error" as const,
                ask: `You asked to merge it ${ago(props.nowMs, askedAt)} ago and it's still open`,
                mine: true,
                minutes: 1,
                since: askedAt,
                waiting: ago(props.nowMs, askedAt),
                actions: stuckActions({
                  chat: lastChat,
                  app: pr.app ?? OTHER,
                  nudge: `I asked you to merge ${ref} (${pr.url}) ${ago(props.nowMs, askedAt)} ago and it's still open. Merge it (gh pr merge --merge), or tell me in one line what's stopping you.`,
                  handOff: `I asked for ${ref} (${pr.url}) to be merged ${ago(props.nowMs, askedAt)} ago and it's still open. Have a chat merge it, or tell me what's stopping it.`,
                }),
              }
            : {
                ...base,
                badge: "Merging",
                tone: "info" as const,
                ask: `You asked ${ago(props.nowMs, askedAt)} ago · ${merging.status === "working" ? "its chat is merging it" : "waiting for its chat"}`,
                mine: false,
                fold: "agents" as const,
              };
        }
        return busy.length > 0
          ? {
              key: `pr:${pr.url}`,
              level: itemLevel(pr.item),
              feature: pr.item?.feature ?? null,
              lane: "merge",
              app: pr.app ?? OTHER,
              badge: "Agents on it",
              tone: "info",
              title,
              meta: ref,
              priority: pr.item?.priority ?? null,
              ask: `${stage.label} once ${busy.map((chat) => chatTitle(chat.title)).join(", ")} ${busy.length === 1 ? "finishes" : "finish"}`,
              mine: false,
              fold: "agents",
              onClick: () => props.onOpenPr(pr),
            }
          : pr.stage === "ready" && props.notes?.releases[pr.url]?.onList
            ? {
                key: `pr:${pr.url}`,
                level: itemLevel(pr.item),
                lane: "merge",
                app: pr.app ?? OTHER,
                badge: "Release list",
                tone: "success",
                title,
                meta: ref,
                ask: "Merges when you press Release now",
                mine: false,
                fold: "release",
                onClick: () => (props.onOpenMerge ?? props.onOpenPr)(pr),
              }
            : {
                key: `pr:${pr.url}`,
                level: itemLevel(pr.item),
                feature: pr.item?.feature ?? null,
                lane: "merge",
                app: pr.app ?? OTHER,
                badge: stage.label,
                tone: stage.tone,
                title,
                meta: ref,
                priority: pr.item?.priority ?? null,
                // Only Merge is his; a failing PR goes back to its chat, a landed one wraps up. A
                // fix no chat is making (none on it, or quiet for a day) is stuck: his to move.
                ...(pr.stage === "ready"
                  ? { mine: true, minutes: 2 }
                  : pr.stage === "fix" && fixer.status === "stuck"
                    ? {
                        badge: "Stuck",
                        mine: true,
                        minutes: 1,
                        ask: `${lastChat ? `${chatTitle(lastChat.title)} stopped` : "No chat is on it"} · needs: ${pr.reasons.join(", ")}`,
                        actions: stuckActions({
                          chat: lastChat,
                          app: pr.app ?? OTHER,
                          nudge: `${ref} (${pr.url}) needs: ${pr.reasons.join(", ")}. Fix it and push, or tell me in one line what's blocking you.`,
                          handOff: `${ref} (${pr.url}) needs: ${pr.reasons.join(", ")}, and ${lastChat ? "its chat stopped" : "no chat is on it"}. Give it to a chat to fix, or close the PR if it's no longer wanted.`,
                        }),
                      }
                    : {
                        mine: false,
                        fold: "agents" as const,
                        ask:
                          pr.stage === "fix"
                            ? `Waiting on ${lastChat ? chatTitle(lastChat.title) : "its chat"} to fix: ${pr.reasons.join(", ")}`
                            : "Already in main: wrap-up closes it",
                      }),
                ...(pr.stage === "ready" ? { href: mergePageUrl(pr.url) } : {}),
                onClick: () =>
                  pr.stage === "ready" && props.onOpenMerge
                    ? props.onOpenMerge(pr)
                    : props.onOpenPr(pr),
              };
      }),
  ];
  const decisions = (props.decisions ?? []).map((decision): Entry => {
    // Who asked, and why, so a card overtaken by events looks it before it's opened.
    const filer = props.chats.find((chat) => chat.threadId === decision.threadId);
    const why = [decision.why, decision.recommended ? `Recommended: ${decision.recommended}` : null]
      .filter(Boolean)
      .join(" · ");
    return {
      key: `decision:${decision.id}`,
      lane: "review",
      app: decision.app ?? OTHER,
      badge: "Decide",
      tone: "warning",
      title: decision.question,
      meta: filer ? `asked by "${chatTitle(filer.title)}"` : "",
      ...(why ? { ask: why } : {}),
      level: props.notes
        ? (deskLevel(props.notes.work[decision.threadId]?.role, null) ?? "planner")
        : "planner",
      waiting: ago(props.nowMs, decision.createdAt),
      since: decision.createdAt,
      mine: true,
      minutes: 2,
      href: decidePageUrl(decision.id),
      onClick: () => props.onOpenDecision?.(decision),
    };
  });
  // A planner's line about an item or PR already listed shows once, as that row.
  const listed = new Set([
    ...props.waiting.flatMap((item) => [item.url, ...item.pullRequests.map((pr) => pr.url)]),
    ...props.prs.flatMap((pr) => [pr.url, pr.item?.url]),
  ]);
  const todos = (props.todos ?? [])
    .filter((todo) => !folded.has(todo))
    .filter((todo) => !todo.line.itemUrl || !listed.has(todo.line.itemUrl))
    .map((todo): Entry => {
      const decide = /^decide\b/i.test(todo.line.text);
      return {
        key: `todo:${todo.threadId}:${todo.line.text}`,
        level: "planner" as const,
        lane: "review",
        app: todo.app ?? OTHER,
        badge: finished.has(todo) ? "Sheet done" : decide ? "Decide" : "Do",
        tone: finished.has(todo) ? "success" : "warning",
        title: todo.line.text,
        meta: "",
        priority: priorityOfUrl(todo.line.itemUrl),
        ask: finished.has(todo)
          ? "Its sheet is finished: press Done to tell the planner"
          : (todo.line.why ?? "from the planner"),
        mine: true,
        ...(decide ? { minutes: 1 } : todo.line.minutes ? { minutes: todo.line.minutes } : {}),
        href: doPageUrl(todo.threadId, todo.line.text),
        ...(todo.line.since
          ? { waiting: ago(props.nowMs, todo.line.since), since: todo.line.since }
          : {}),
        todo,
        onClick: () => props.onOpenTodo?.(todo),
      };
    });
  const bumps = props.prs.filter((pr) => pr.stage === "ready" && isDependencyUpdate(pr)).length;
  const order = (entry: Entry) => VERB_ORDER[entry.badge] ?? 8;
  // Nothing waits quietly for long: a wait with no move for hours comes to him with a nudge.
  const watched = entries.map((entry): Entry => {
    const { target, state } = chatById(entry.chatId ?? null);
    if (!entry.moved?.at || !quietTooLong(entry, state?.working ?? false, props.nowMs))
      return entry;
    const { fold: _fold, ...rest } = entry;
    const quiet = ago(props.nowMs, entry.moved.at);
    const last = entry.moved.text;
    return {
      ...rest,
      badge: "Stuck",
      tone: "error",
      mine: true,
      minutes: 1,
      ask: `No move for ${quiet}. Last: ${last}`,
      waiting: quiet,
      since: entry.moved.at,
      actions: stuckActions({
        chat: target,
        app: entry.app,
        nudge: `"${entry.title}" has had no move for ${quiet}. Your last word was: "${last}". Carry on, or tell me in one line what's blocking you.`,
        handOff: `"${entry.title}" has had no move for ${quiet} (last: "${last}"). Give it to a chat to carry on, or tell me it's blocked and on what.`,
      }),
    };
  });
  return {
    entries: [...decisions, ...todos, ...watched].toSorted((a, b) => order(a) - order(b)),
    bumps,
  };
}

/**
 * Quick view (Board contract): the bar and the brief only (what it is, why, how long, what's
 * asked of him) with one primary Open; the stage screen holds the rest.
 */
function NowQuickView(props: {
  readonly entry: Entry | null;
  readonly onClose: () => void;
  readonly onOpen: (entry: Entry) => void;
  readonly onLater?: ((entry: Entry) => void) | undefined;
}) {
  const { entry } = props;
  const line = entry?.todo?.line;
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="sm:max-w-xl">
        {entry ? (
          <div className="flex max-h-[80vh] min-h-0 flex-col gap-4 overflow-y-auto p-5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <VerbChip verb={entry.badge} />
              {entry.app === OTHER ? null : (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <AppDot app={entry.app} />
                  {entry.app}
                </span>
              )}
              {entry.waiting ? (
                <span className="text-xs text-muted-foreground">waiting {entry.waiting}</span>
              ) : null}
            </div>
            <DialogTitle>{entry.title}</DialogTitle>
            <section className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 px-3 py-2">
              <span className="text-xs font-semibold">
                Required from you{entry.minutes ? ` · about ${entry.minutes} min` : ""}
              </span>
              <span>{entry.ask ?? entry.meta}</span>
            </section>
            {line?.unblocks ? (
              <p className="text-muted-foreground">Unblocks: {line.unblocks}</p>
            ) : null}
            {line?.steps && line.steps.length > 0 ? (
              <section className="flex flex-col gap-1">
                <DeskHeading>Steps · {line.steps.length}</DeskHeading>
                <ol className="flex flex-col gap-1">
                  {line.steps.map((step, index) => (
                    <li key={step.text} className="flex gap-2">
                      <span className="w-4 shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">
                        {index + 1}
                      </span>
                      <span>{step.text}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
            <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-3">
              {/* A stage screen is its own tab (the Board contract), so the Board stays where it was. */}
              {entry.href ? (
                <Button
                  className="flex-1"
                  render={<a href={entry.href} target="_blank" rel="noreferrer" />}
                  onClick={props.onClose}
                >
                  Open ↗
                </Button>
              ) : (
                <Button className="flex-1" onClick={() => props.onOpen(entry)}>
                  Open
                </Button>
              )}
              {(entry.actions ?? []).map((action) => (
                <Button
                  key={action.label}
                  variant="outline"
                  onClick={() => {
                    action.run();
                    props.onClose();
                  }}
                >
                  {action.label}
                </Button>
              ))}
              {props.onLater ? (
                <Button variant="ghost" onClick={() => props.onLater?.(entry)}>
                  Later
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
