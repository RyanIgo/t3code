import { AlarmClockIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";

import { ChatPopup, type PopupChat } from "../chatPopup/ChatPopup";
import { useOpenItem } from "../desktopHome/desktopParts";
import { refreshNeeds, type RowSnooze, snooze, useNeeds } from "../needs/needsData";
import { NEED_WORD } from "../needs/oneList.logic";
import { backAt, splitAsk } from "../phoneNeeds/phoneNeedsData";
import { shortLinks, type UrgentRow } from "../phoneNow/phoneNowData";
import { failToast, useOpenChat } from "../phoneNow/phoneParts";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import { PHONE_ITEMS_TAB_FLAG } from "../phoneTabs/phoneTabs";
import { useReleaseFlag } from "../releaseFlags";
import { useScreenNow } from "../useScreenNow";
import { useRepoLinks } from "../useRepoLinks";
import { type CardOpeners, EntryCard } from "./EntryCard";
import { setMeFilter } from "./meFilter";
import type { MeCard, MeView } from "./meList.logic";
import { useMeView } from "./useMeView";
import { YourTurnList } from "./YourTurn";
import { useWaitingCount } from "./waitingCount";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";

/**
 * A line that stays at the top of the scrolling list while its cards go by. It takes the panel's
 * own color (each box down from the scroller passes it on), so cards don't show through in any
 * theme, and reaches past the cards' edges to cover the J / K ring. EntryCard's `scroll-mt`
 * clears both lines.
 */
const PINNED = "sticky -mx-1 bg-inherit px-1";
const PINNED_CHAT = cn(PINNED, "top-0 z-20");
/**
 * Fleet fork: the Me list. Everything waiting on Rigo as cards he answers in place, by chat and
 * then by work item, filtered by what to do (Fix, Approve, Answer, Test) or one chat. The phone's
 * Home and the computer's left column are this one list.
 */
export function MeList(props: {
  readonly computer: boolean;
  /** Who waits on him by their machine's word, and what was put off by row. */
  readonly rows: ReadonlyArray<UrgentRow>;
  readonly snoozedRows: ReadonlyArray<RowSnooze>;
  readonly openKey?: string | null;
  /** Opens a card in the computer's main area. */
  readonly onOpenLarge?: ((key: string) => void) | undefined;
}) {
  const { computer } = props;
  const { view, turn, sketchesInChat } = useMeView(props.rows);
  // One waiting number: the heading and the All and Test chips count the sketches too.
  const total = useWaitingCount();
  const [popup, setPopup] = useState<PopupChat | null>(null);
  const openThread = useOpenChat();
  const openWorkItem = useOpenItem();
  const links = useRepoLinks();
  const { onOpenLarge } = props;

  const showPopup = (card: MeCard, start: "chat" | "item") =>
    card.threadId &&
    setPopup({
      threadId: card.threadId,
      environmentId: card.environmentId,
      title: card.chatName,
      ...(card.item ? { item: card.item } : {}),
      start,
    });
  // Stable, so a chat's tick somewhere else doesn't redraw every card.
  const chat = useStableCallback((card: MeCard) => {
    if (!card.threadId) return;
    if (computer) openThread(card.threadId, card.environmentId);
    else showPopup(card, "chat");
  });
  const item = useStableCallback((card: MeCard) => {
    if (!card.threadId || !card.item) return;
    if (computer)
      openWorkItem(
        { threadId: card.threadId, environmentId: card.environmentId },
        card.item.number,
      );
    else showPopup(card, "item");
  });
  const ticket = useStableCallback((app: string, id: string) => links.open(app, id));
  const large = useStableCallback((card: MeCard) => onOpenLarge?.(card.key));
  const hasLarge = computer && onOpenLarge !== undefined;
  const openers: CardOpeners = { chat, item, ticket, large: hasLarge ? large : null };
  const openKey = props.openKey ?? null;

  return (
    <section
      className="isolate @container flex min-w-0 flex-col gap-2 bg-inherit"
      aria-label={computer ? "Waiting on you" : "Needs you"}
    >
      <MeHead
        view={view}
        computer={computer}
        snoozedRows={props.snoozedRows}
        total={total}
        chipSketches={sketchesInChat}
      />
      <YourTurnList rows={turn} computer={computer} openKey={openKey} openers={openers} />
      {view.open.length > 0 ? (
        <div className="flex flex-col gap-1.5 bg-inherit pt-2">
          <h3 className="text-xs font-semibold">
            Also open{" "}
            <span className="font-normal text-muted-foreground">· not in the number above</span>
          </h3>
          {view.open.map((card) => (
            <div key={card.key} className="flex flex-col gap-1 bg-inherit">
              <span className={cn(PINNED_CHAT, "truncate py-1 text-xs text-muted-foreground")}>
                {[card.chatName, card.app].filter(Boolean).join(" · ")}
              </span>
              <EntryCard
                card={card}
                computer={computer}
                active={card.key === openKey}
                openers={openers}
              />
            </div>
          ))}
        </div>
      ) : null}
      {computer ? null : <ChatPopup chat={popup} onClose={() => setPopup(null)} />}
    </section>
  );
}

/** The number, what is snoozed, one chat or all, and the four words with their counts. */
function MeHead(props: {
  readonly view: MeView;
  readonly computer: boolean;
  readonly snoozedRows: ReadonlyArray<RowSnooze>;
  /** The one waiting number, and the sketches the All and Test chips add. */
  readonly total: number;
  readonly chipSketches: number;
}) {
  const { view, computer } = props;
  // Filter chips a thumb can hit: 44px tall, 8px apart.
  const touch = usePhoneFixes() && !computer;
  // On the phone the chips wrap, so the last one is never cut off at the edge.
  const wrapChips = useReleaseFlag(PHONE_ITEMS_TAB_FLAG);
  const { filter } = view;
  const everything = props.total;
  const { chipSketches } = props;
  const pick = (chat: string | null) => setMeFilter({ ...filter, chat });
  const hideEmpty = useReleaseFlag(ONE_COUNT_FLAG);
  return (
    <>
      <h2
        className={cn("flex items-center gap-2 font-semibold", computer ? "text-sm" : "text-base")}
      >
        Your turn
        <span
          className={cn(
            "rounded-full px-1.5 text-xs leading-5 tabular-nums",
            everything > 0 ? "bg-destructive text-white" : "bg-muted text-muted-foreground",
          )}
        >
          {everything}
        </span>
        <Snoozed computer={computer} rows={props.snoozedRows} />
      </h2>
      <div className={cn("flex items-center", touch ? "gap-2" : "gap-1.5")}>
        <ChatFilter view={view} computer={computer} total={everything} onPick={pick} />
        {filter.chat !== null ? (
          <Button
            size={touch ? "icon-xl" : "icon-xs"}
            variant="ghost"
            aria-label="Show all chats"
            onClick={() => pick(null)}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
      <div
        role="group"
        aria-label="What to do"
        className={cn(
          "flex",
          computer || wrapChips ? "flex-wrap gap-1.5 ipad:gap-2" : "overflow-x-auto pb-0.5",
          touch ? "gap-2 overscroll-x-contain" : !computer && "gap-1.5",
        )}
      >
        {[{ word: null, n: view.total }, ...view.words].map(({ word, n: cardCount }) => {
          const n = word === null || word === "test" ? cardCount + chipSketches : cardCount;
          // A kind with nothing waiting takes no chip, unless it is the one picked.
          if (hideEmpty && word !== null && n === 0 && filter.word !== word) return null;
          return (
            <button
              key={word ?? "all"}
              type="button"
              aria-pressed={filter.word === word}
              onClick={() => setMeFilter({ ...filter, word })}
              className={cn(
                "shrink-0 cursor-pointer rounded-full border text-xs whitespace-nowrap",
                computer
                  ? "px-2 py-0.5 ipad:min-h-11 ipad:px-4 ipad:text-sm"
                  : touch
                    ? "min-h-11 touch-manipulation px-4 text-sm"
                    : "px-3 py-1",
                filter.word === word
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-foreground hover:bg-muted",
              )}
            >
              {word === null ? "All" : NEED_WORD[word]} {n}
            </button>
          );
        })}
      </div>
    </>
  );
}

const PILL =
  "flex min-w-0 cursor-pointer items-center gap-1 rounded-full border bg-card text-xs hover:bg-muted active:bg-muted ipad:min-h-11 ipad:px-4 ipad:text-sm";

/** One chat or all: a menu at a computer, a sheet on the phone. */
function ChatFilter(props: {
  readonly view: MeView;
  readonly computer: boolean;
  readonly total: number;
  readonly onPick: (chat: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const touch = usePhoneFixes() && !props.computer;
  const { chats, filter } = props.view;
  const rows = [{ key: "", name: "All chats", count: props.total }, ...chats];
  const selected = filter.chat ?? "";
  const pick = (key: string) => {
    props.onPick(key === "" ? null : key);
    setOpen(false);
  };
  const label = (
    <>
      <span className="truncate">
        {rows.find((row) => row.key === selected)?.name ?? "All chats"}
      </span>
      <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden />
    </>
  );
  if (props.computer)
    return (
      <Menu open={open} onOpenChange={setOpen}>
        <MenuTrigger
          render={<button type="button" className={cn(PILL, "px-2 py-0.5 font-semibold")} />}
        >
          {label}
        </MenuTrigger>
        <MenuPopup align="start" width="content">
          <MenuRadioGroup value={selected} onValueChange={(key) => pick(String(key))}>
            {rows.map((row) => (
              <MenuRadioItem key={row.key || "all"} value={row.key}>
                <span className="flex items-center gap-3">
                  <span className="max-w-72 min-w-0 flex-1 truncate">{row.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{row.count}</span>
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    );
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          PILL,
          "px-3 font-semibold",
          touch ? "min-h-11 touch-manipulation text-sm" : "py-1",
        )}
      >
        {label}
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh]">
          <div className="flex flex-col gap-1.5 overflow-y-auto p-4 pb-safe">
            <h3 className="pb-1 text-base font-semibold">Show one chat</h3>
            {rows.map((row) => (
              <button
                key={row.key || "all"}
                type="button"
                aria-pressed={selected === row.key}
                onClick={() => pick(row.key)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-left text-sm active:bg-muted",
                  selected === row.key && "border-primary bg-accent",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                <span className="text-xs text-muted-foreground">{row.count}</span>
              </button>
            ))}
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

/** What was put off with Later: a small pop-up at a computer, a sheet on the phone. */
function Snoozed(props: { readonly computer: boolean; readonly rows: ReadonlyArray<RowSnooze> }) {
  const [open, setOpen] = useState(false);
  const touch = usePhoneFixes() && !props.computer;
  const list = useNeeds();
  // A Needs you entry is on the list by its own record; only a chat's pop-up is put off by row.
  const rows = props.rows.filter((row) => !row.key.startsWith("need:"));
  const entries = [
    ...(list.later ?? []).map((need) => ({
      key: `need:${need.id}`,
      title: splitAsk(shortLinks(need.text)).what,
      where: [
        need.chat ?? need.app,
        need.item ? (need.item.number === 0 ? need.item.title : `#${need.item.number}`) : null,
      ],
      until: need.until,
      // The hub's snooze takes a time: now brings it back.
      back: () => snooze({ need }, new Date()),
    })),
    ...(list.snoozedTickets ?? []).map((ticket) => ({
      key: `ticket:${ticket.id}`,
      title: `Hot fix · ${ticket.title}`,
      where: [ticket.app],
      until: ticket.until,
      back: () => snooze({ ticket }, null),
    })),
    ...rows.map((row) => ({
      key: `row:${row.key}`,
      title: row.title,
      where: [row.detail],
      until: row.until,
      back: () => snooze({ row }, null),
    })),
  ].toSorted((a, b) => a.until.localeCompare(b.until));
  if (entries.length === 0) return null;
  const label = (
    <>
      <AlarmClockIcon className="size-3.5" aria-hidden /> {entries.length} snoozed
    </>
  );
  const body = <SnoozedList entries={entries} />;
  if (props.computer)
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className={cn(PILL, "ms-auto px-2 py-0.5 font-normal text-muted-foreground")}
            />
          }
        >
          {label}
        </PopoverTrigger>
        <PopoverPopup align="start" width="md">
          {body}
        </PopoverPopup>
      </Popover>
    );
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          PILL,
          "ms-auto px-2.5 font-normal text-muted-foreground",
          touch ? "min-h-11 touch-manipulation" : "py-1",
        )}
      >
        {label}
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh]">
          <div className="overflow-y-auto p-4 pb-safe">{body}</div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

function SnoozedList(props: {
  readonly entries: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly where: ReadonlyArray<string | null>;
    readonly until: string;
    readonly back: () => Promise<unknown>;
  }>;
}) {
  const [busy, setBusy] = useState(false);
  const now = useScreenNow();
  const bringBack = (change: Promise<unknown>) => {
    setBusy(true);
    void change
      .then(() => refreshNeeds())
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Snoozed</h3>
      <p className="text-xs text-muted-foreground">
        Each comes back on its own at its time. Bring one back now if it can't wait.
      </p>
      {props.entries.map((entry) => (
        <div key={entry.key} className="flex items-center gap-2 rounded-lg border bg-card p-2">
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 block text-sm font-medium">{entry.title}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {[...entry.where, backAt(entry.until, now)].filter(Boolean).join(" · ")}
            </span>
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => bringBack(entry.back())}
          >
            Bring back
          </Button>
        </div>
      ))}
    </div>
  );
}
