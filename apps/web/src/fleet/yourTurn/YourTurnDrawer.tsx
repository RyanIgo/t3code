import { CheckIcon, ChevronRightIcon, FlagIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { useSidebar } from "~/components/ui/sidebar";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";

import { useOpenItem } from "../desktopHome/desktopParts";
import { type EarlyFinish, useNeeds } from "../needs/needsData";
import { useReleaseFlag } from "../releaseFlags";
import { useOpenChat } from "../phoneNow/phoneParts";
import { useRepoLinks } from "../useRepoLinks";
import { type CardOpeners, EntryCard } from "../meList/EntryCard";
import { meCards } from "../meList/meList.logic";
import { placeOf, SketchCard } from "../meList/YourTurn";
import {
  TURN_LABEL,
  turnCountLabel,
  turnGroups,
  type TurnRow,
  turnTitle,
  yourTurn,
} from "../meList/yourTurn.logic";

/** milestone check-ins and early finishes. */
const MILESTONE_CHECKINS_FLAG = "306f395d7de6";

let open = false;
const listeners = new Set<() => void>();
const setOpen = (next: boolean) => {
  open = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** Opens the drawer from anywhere (the count, a phone chat's line). */
const openTurnDrawer = () => setOpen(true);
export const closeTurnDrawer = () => setOpen(false);

/** Every row on Your turn, with its Now and check-in groups. */
function useTurnGroups() {
  const needs = useNeeds();
  return turnGroups(yourTurn(meCards(needs), needs.review ?? []), needs.checkIn?.next.time ?? null);
}

/**
 * The one count, in the same spot on every screen: "2 now · 4 at 12:30", or All clear. Pressing it
 * opens the drawer. `size` "touch" is the phone's 44px target.
 */
export function YourTurnCount(props: { readonly size?: "bar" | "touch" }) {
  const groups = useTurnGroups();
  const label = turnCountLabel(groups);
  const urgent = groups.nowCount > 0;
  return (
    <button
      type="button"
      onClick={openTurnDrawer}
      aria-label={label ? `Your turn: ${label}` : "Your turn: all clear"}
      className={cn(
        "relative z-10 flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border text-xs font-semibold whitespace-nowrap tabular-nums outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        props.size === "touch" ? "min-h-11 px-3" : "h-7 px-2",
        urgent
          ? "border-destructive/40 bg-destructive/8 text-destructive hover:bg-destructive/14"
          : label
            ? "border-info/40 bg-info/8 text-info-foreground hover:bg-info/14"
            : "bg-card text-muted-foreground hover:bg-muted",
      )}
    >
      {urgent ? <span aria-hidden className="size-1.5 rounded-full bg-destructive" /> : null}
      {label ?? (
        <>
          <CheckIcon aria-hidden className="size-3.5 text-success" /> All clear
        </>
      )}
    </button>
  );
}

/** Mounted once in the app shell: the drawer over the left side, opened by any count. */
export function YourTurnDrawerHost() {
  const shown = useSyncExternalStore(subscribe, () => open);
  return (
    <Sheet open={shown} onOpenChange={setOpen}>
      <SheetPopup side="left" className="max-w-[min(28rem,100vw)]">
        {shown ? <DrawerBody /> : null}
      </SheetPopup>
    </Sheet>
  );
}

function DrawerBody() {
  const groups = useTurnGroups();
  const { isMobile } = useSidebar();
  const computer = !isMobile;
  const openThread = useOpenChat();
  const openWorkItem = useOpenItem();
  const links = useRepoLinks();
  const [expanded, setExpanded] = useState<string | null>(null);
  const close = () => setOpen(false);
  const chat = useStableCallback((card: Parameters<NonNullable<CardOpeners["chat"]>>[0]) => {
    if (!card.threadId) return;
    close();
    openThread(card.threadId, card.environmentId);
  });
  const item = useStableCallback((card: Parameters<NonNullable<CardOpeners["item"]>>[0]) => {
    if (!card.threadId || !card.item) return;
    close();
    openWorkItem({ threadId: card.threadId, environmentId: card.environmentId }, card.item.number);
  });
  const ticket = useStableCallback((app: string, id: string) => {
    close();
    links.open(app, id);
  });
  const openers: CardOpeners = { chat, item, ticket, large: null };
  const toggle = (key: string) => setExpanded((was) => (was === key ? null : key));
  const empty = groups.now.length === 0 && groups.later.length === 0;
  const earlyOn = useReleaseFlag(MILESTONE_CHECKINS_FLAG);
  const checkIn = useNeeds().checkIn;
  const early = earlyOn ? (checkIn?.early ?? []) : [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-3 pe-12">
        <SheetTitle>Your turn</SheetTitle>
        <span className="text-xs text-muted-foreground tabular-nums">
          {turnCountLabel(groups) ?? ""}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3 pb-safe">
        {empty ? (
          <p className="flex items-center gap-2 rounded-xl border bg-card p-3 text-sm text-muted-foreground">
            <CheckIcon className="size-4 shrink-0 text-success" aria-hidden />
            Nothing is waiting on you.
          </p>
        ) : null}
        {groups.now.length > 0 ? (
          <Group title="Now" note="work has stopped">
            {groups.now.map((row) => (
              <Row
                key={row.key}
                row={row}
                expanded={expanded === row.key}
                onToggle={() => toggle(row.key)}
                computer={computer}
                openers={openers}
              />
            ))}
          </Group>
        ) : null}
        {early.length > 0 ? (
          <Group
            title="Finished early"
            note={`${early.length}`}
            footer="Ready before their check-in. Nothing to answer; open one to look now, or see it at its check-in."
          >
            {early.map((finish) => (
              <EarlyRow
                key={finish.id}
                finish={finish}
                onOpen={() => {
                  close();
                  openWorkItem(finish, finish.item.number);
                }}
              />
            ))}
          </Group>
        ) : null}
        {groups.later.length > 0 ? (
          <Group
            title={`At the ${groups.slot ?? "next"} check-in`}
            note={`${groups.laterCount}`}
            footer={`Answer any of these early if you like; they come back together at ${groups.slot ?? "the next check-in"} otherwise.`}
          >
            {groups.later.map((row) => (
              <Row
                key={row.key}
                row={row}
                expanded={expanded === row.key}
                onToggle={() => toggle(row.key)}
                computer={computer}
                openers={openers}
              />
            ))}
          </Group>
        ) : null}
      </div>
    </div>
  );
}

function Group(props: {
  readonly title: string;
  readonly note: string;
  readonly footer?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-1.5">
      <h3 className="px-1 text-xs font-semibold">
        {props.title} <span className="font-normal text-muted-foreground">· {props.note}</span>
      </h3>
      <ol className="flex flex-col gap-1.5">{props.children}</ol>
      {props.footer ? <p className="px-1 text-xs text-muted-foreground">{props.footer}</p> : null}
    </section>
  );
}

const clockOf = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  })
    .format(new Date(iso))
    .replace(/\s?[AP]M$/, "");

/** a milestone that merged ahead of its check-in; pressed, its work item opens. */
function EarlyRow(props: { readonly finish: EarlyFinish; readonly onOpen: () => void }) {
  const { finish } = props;
  return (
    <li className="flex min-w-0">
      <button
        type="button"
        onClick={props.onOpen}
        className="flex min-h-11 w-full min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-success/40 bg-success/6 px-2.5 py-2 text-start hover:bg-success/12"
      >
        <FlagIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-xs text-muted-foreground">
            Charter #{finish.charter.number} · {finish.charter.title}
          </span>
          <span className="min-w-0 text-sm leading-snug font-medium wrap-anywhere">
            {finish.milestone ? `${finish.milestone} finished` : `#${finish.item.number} finished`}{" "}
            at {clockOf(finish.at)}, ahead of the {finish.checkIn.time} check-in
          </span>
          <span className="truncate text-xs text-muted-foreground">
            #{finish.item.number} {finish.item.title}
          </span>
        </span>
      </button>
    </li>
  );
}

/** One ask: where it's from, its kind and what to do; pressed, the whole card opens in place. */
function Row(props: {
  readonly row: TurnRow;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly computer: boolean;
  readonly openers: CardOpeners;
}) {
  const { row, expanded } = props;
  return (
    <li className="flex min-w-0 flex-col gap-1">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={props.onToggle}
        className={cn(
          "flex min-h-11 w-full min-w-0 cursor-pointer items-start gap-2 rounded-lg border bg-card px-2.5 py-2 text-start hover:bg-muted/60",
          expanded && "items-center border-transparent bg-transparent",
        )}
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0 text-muted-foreground",
            expanded && "mt-0",
            expanded && "rotate-90",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-xs text-muted-foreground">{placeOf(row)}</span>
          {/* Open, the card below says it; the row keeps only where it's from. */}
          {expanded ? null : (
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="shrink-0 rounded-full bg-muted px-1.5 text-2xs leading-4 font-semibold text-muted-foreground">
                {TURN_LABEL[row.kind]}
              </span>
              <span className="min-w-0 text-sm leading-snug font-medium wrap-anywhere">
                {turnTitle(row)}
              </span>
            </span>
          )}
        </span>
      </button>
      {expanded ? (
        row.card ? (
          <EntryCard
            card={row.card}
            computer={props.computer}
            openers={props.openers}
            turn={{ label: TURN_LABEL[row.kind], unblocks: row.unblocks }}
          />
        ) : row.sketch ? (
          <SketchCard row={row} />
        ) : null
      ) : null}
    </li>
  );
}
