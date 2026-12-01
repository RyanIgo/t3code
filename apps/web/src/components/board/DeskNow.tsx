import { Fragment, type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { Schema } from "effect";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useQuietThreadShells } from "../../state/entities";
import { cn } from "../../lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  ago,
  buildNowEntries,
  type Entry,
  type NowInput,
  OTHER,
  type ThreadState,
} from "./workStatus.logic";
import type { CardChatState } from "./boardCards.logic";
import { chatTitle } from "./desk.logic";
import { DeskHeading } from "./DeskParts";
import { closeSheet, useHubSheets } from "./deskSheets";
import { pushedUntil } from "./deskNotes.logic";
import { AppDot, appColor, LevelMark, VerbChip } from "./deskLevels";
import { arrivals, backAgain, stamp } from "./deskFocus.logic";
import { resolveFleetBoardCard } from "./fleetBoard.logic";
import { saveInboxNote } from "./deskNotesStore";
import { useSendToChat } from "./deskSend";
import { BEHIND_GROUPS, type BehindGroup, behindGroup } from "./nowGroups.logic";

const TIMES = Schema.Record(Schema.String, Schema.Number);
const NO_TIMES: Record<string, number> = {};

/**
 * Fleet fork: the Now tab. One queue of what only Rigo can move, each row saying what he'll do
 * and about how long it takes; agents' work and finished turns fold away below it.
 */
export function NowView(
  props: Omit<NowInput, "sheets" | "threadOf"> & {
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
/** The Now queue for this device: the shared rules, fed this browser's sheets and chats. */
export function useNowEntries(props: Omit<NowInput, "sheets" | "threadOf">): {
  readonly entries: ReadonlyArray<Entry>;
  readonly bumps: number;
} {
  const sheets = useHubSheets();
  const sendToChat = useSendToChat();
  // Every chat this device knows, including ones the Board lists under their parent.
  const shells = useQuietThreadShells();
  const threadOf = (threadId: string): ThreadState | null => {
    const shell = shells.find((thread) => thread.id === threadId);
    if (!shell) return null;
    const card = resolveFleetBoardCard(shell);
    return {
      environmentId: shell.environmentId,
      threadId,
      title: shell.title,
      working: card.tone === "working",
      needsYou: card.column === "needs",
      since: card.since ?? shell.updatedAt ?? null,
    };
  };
  return buildNowEntries(
    { ...props, sheets, threadOf },
    {
      say: (chat, text, done) =>
        void sendToChat(chat, text).then((ok) =>
          toastManager.add(
            ok
              ? { type: "success", title: done }
              : { type: "error", title: "Couldn't send it", description: chatTitle(chat.title) },
          ),
        ),
      closeSheet: (id) =>
        void closeSheet(id, true).then((ok) =>
          toastManager.add(
            ok
              ? { type: "success", title: "Sheet closed" }
              : { type: "error", title: "Couldn't close the sheet" },
          ),
        ),
      saveInboxNote,
    },
  );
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
