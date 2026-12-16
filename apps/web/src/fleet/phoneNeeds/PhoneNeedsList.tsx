import { AlarmClockIcon, CheckIcon, ChevronDownIcon, MessageSquareIcon, XIcon } from "lucide-react";
import { NeedRelease } from "../needs/NeedTypeBadge";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { ChatPopup, type PopupChat } from "../chatPopup/ChatPopup";
import {
  answerNeed,
  type LaterNeed,
  NEED_TYPE_LABEL,
  type NeedType,
  needTag,
  refreshNeeds,
  type RowSnooze,
  snooze,
  type SnoozedTicket,
  useNeeds,
} from "../needs/needsData";
import { shortLinks, ticketNext } from "../phoneNow/phoneNowData";
import { failToast, ReplyBox } from "../phoneNow/phoneParts";
import { useOneList } from "../needs/OneList";
import { PHONE_CLEAN_FLAG } from "../phoneClean";
import { useReleaseFlag } from "../releaseFlags";
import { useUrgentRows } from "../phoneNow/urgentRows";
import { useRepoLinks } from "../useRepoLinks";
import { timeAgo } from "../workItems/workItems";
import {
  backAt,
  chatChoices,
  type ChatGroup,
  filterCards,
  groupCards,
  laterTimes,
  NEED_TYPES,
  type NeedCard,
  needCards,
  type NeedsFilter,
  optionView,
  splitAsk,
  type WaitingChat,
} from "./phoneNeedsData";

const TYPE_TONE: Record<NeedType, { readonly chip: string; readonly edge: string }> = {
  blocking: { chip: "bg-destructive/12 text-destructive", edge: "border-l-destructive" },
  question: { chip: "bg-guest/15 text-guest-foreground", edge: "border-l-guest" },
  "pre-release": { chip: "bg-warning/15 text-warning-foreground", edge: "border-l-warning" },
  "post-release": { chip: "bg-info/12 text-info-foreground", edge: "border-l-info" },
};

const TYPE_SHORT: Record<NeedType, string> = {
  blocking: "Blocking",
  question: "Question",
  "pre-release": "Pre-release",
  "post-release": "Post-release",
};

/**
 * Fleet fork: the phone's Needs you. Every entry grouped by chat, then by work item; a filter
 * for one chat and one for type. Each card says what to decide, why, the recommendation and the
 * choices to tap, with a free-text answer, Later, and the chat or work item in a pop-up over the
 * list (closing it leaves the list where it was).
 */
export function PhoneNeedsList(props: { readonly now: Date }) {
  const { now } = props;
  const { data, urgent, snoozedRows } = useUrgentRows();
  // The whole list, item questions included (the phone's Now leaves those to its Answer tab).
  const list = useNeeds();
  // The heading's number is the one list's, the same as the tab bar and the side panel.
  const oneNumber = useOneList().total;
  const clean = useReleaseFlag(PHONE_CLEAN_FLAG);
  const [filter, setFilter] = useState<NeedsFilter>({ chat: null, type: null });
  const [picking, setPicking] = useState(false);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [popup, setPopup] = useState<PopupChat | null>(null);

  // A no-item entry an older build snoozed by its row key stays off until that snooze ends.
  const rowSnoozed = new Set(
    (data.rowSnoozes ?? []).map((snoozed) => `${snoozed.key}@${snoozed.rowAt}`),
  );
  const needs = list.needs.filter(
    (need) => need.item !== null || !rowSnoozed.has(`need:${need.id}@${need.at}`),
  );
  const waiting = urgent.flatMap((row): WaitingChat[] =>
    row.kind === "chat"
      ? [
          {
            key: row.key,
            threadId: row.threadId,
            environmentId: row.environmentId,
            title: row.title,
            reason: row.reason,
            app: row.app,
            at: row.at,
          },
        ]
      : [],
  );
  // Checks to test wait in the review queue, not here.
  const cards = needCards(needs, data.hotfixes, waiting);
  // A chat the filter names that has nothing left reads as no filter.
  const chats = chatChoices(cards);
  const chatOn = filter.chat !== null && chats.some((chat) => chat.key === filter.chat);
  const shown = filterCards(cards, { ...filter, chat: chatOn ? filter.chat : null });
  const groups = groupCards(shown);
  const later = list.later ?? [];
  const snoozedTickets = data.snoozedTickets ?? [];
  const snoozedCount = later.length + snoozedTickets.length + snoozedRows.length;
  const typeCount = (type: NeedType) =>
    filterCards(cards, { chat: chatOn ? filter.chat : null, type }).length;
  const chatTitle = chatOn ? chats.find((chat) => chat.key === filter.chat)?.name : null;

  return (
    <section className="flex flex-col gap-2" aria-label="Needs you">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        Needs you
        <span className="rounded-full bg-destructive px-1.5 text-xs leading-5 text-white">
          {clean ? oneNumber : cards.length}
        </span>
        {snoozedCount > 0 ? (
          <button
            type="button"
            onClick={() => setShowSnoozed(true)}
            className="ms-auto flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-normal text-muted-foreground active:bg-muted"
          >
            <AlarmClockIcon className="size-3.5" aria-hidden /> {snoozedCount} snoozed
          </button>
        ) : null}
      </h2>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="flex min-w-0 cursor-pointer items-center gap-1 rounded-full border bg-card px-3 py-1 text-xs font-semibold active:bg-muted"
        >
          <span className="truncate">{chatTitle ?? "All chats"}</span>
          <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden />
        </button>
        {chatOn ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Show all chats"
            onClick={() => setFilter({ ...filter, chat: null })}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-0.5">
        {[null, ...NEED_TYPES].map((type) => (
          <button
            key={type ?? "all"}
            type="button"
            aria-pressed={filter.type === type}
            onClick={() => setFilter({ ...filter, type })}
            className={cn(
              "shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs whitespace-nowrap",
              filter.type === type
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-foreground",
            )}
          >
            {type === null ? "All" : `${TYPE_SHORT[type]} ${typeCount(type)}`}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Blocking, then questions, pre-release and post-release; tickets first within each.
      </p>

      {groups.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          <CheckIcon className="size-4 text-success" aria-hidden />
          {cards.length === 0 ? "Nothing needs you." : "Nothing here with these filters."}
        </p>
      ) : (
        groups.map((group) => (
          <ChatSection key={group.key} group={group} now={now} onPopup={setPopup} />
        ))
      )}

      <ChatPicker
        open={picking}
        chats={chats}
        total={clean ? oneNumber : cards.length}
        selected={chatOn ? filter.chat : null}
        onPick={(chat) => {
          setFilter({ ...filter, chat });
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
      <SnoozedSheet
        open={showSnoozed}
        now={now}
        later={later}
        tickets={snoozedTickets}
        rows={snoozedRows}
        onClose={() => setShowSnoozed(false)}
      />
      <ChatPopup chat={popup} onClose={() => setPopup(null)} />
    </section>
  );
}

function ChatSection(props: {
  readonly group: ChatGroup;
  readonly now: Date;
  readonly onPopup: (popup: PopupChat) => void;
}) {
  const { group } = props;
  const openChat = () =>
    group.threadId &&
    props.onPopup({
      threadId: group.threadId,
      environmentId: group.environmentId,
      title: group.name,
    });
  return (
    <div className="flex flex-col gap-1.5 pt-2" data-needs-chat={group.key}>
      <div className="flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">
          {initials(group.app ?? group.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-tight font-semibold">{group.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[group.app, `${group.count} for you`].filter(Boolean).join(" · ")}
          </span>
        </span>
        {group.threadId ? (
          <Button size="xs" variant="outline" className="shrink-0" onClick={openChat}>
            Open chat
          </Button>
        ) : null}
      </div>
      {group.items.map((itemGroup) => (
        <div key={itemGroup.key} className="flex flex-col gap-1.5 ps-4">
          <ItemHeader
            item={itemGroup.item}
            onOpen={
              itemGroup.item && group.threadId
                ? () =>
                    props.onPopup({
                      threadId: group.threadId!,
                      environmentId: group.environmentId,
                      title: group.name,
                      item: itemGroup.item!,
                      start: "item",
                    })
                : null
            }
          />
          {itemGroup.cards.map((card) => (
            <EntryCard key={card.key} card={card} now={props.now} onPopup={props.onPopup} />
          ))}
        </div>
      ))}
    </div>
  );
}

function ItemHeader(props: {
  readonly item: { readonly number: number; readonly title: string } | null;
  readonly onOpen: (() => void) | null;
}) {
  const { item } = props;
  return (
    <div className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
      {item === null ? (
        <span className="font-semibold text-foreground">Not on a work item</span>
      ) : item.number === 0 ? (
        <span className="font-semibold text-foreground">{item.title}</span>
      ) : (
        <span className="min-w-0">
          <span className="font-semibold text-foreground">#{item.number}</span> {item.title}
        </span>
      )}
      {props.onOpen ? (
        <button
          type="button"
          onClick={props.onOpen}
          className="ms-auto shrink-0 cursor-pointer underline underline-offset-2"
        >
          Open
        </button>
      ) : null}
    </div>
  );
}

/** One entry: type, what, why, the recommendation and choices, a reply, Later. */
function EntryCard(props: {
  readonly card: NeedCard;
  readonly now: Date;
  readonly onPopup: (popup: PopupChat) => void;
}) {
  const { card, now } = props;
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const links = useRepoLinks();
  const run = (change: Promise<unknown>, done?: string) => {
    setBusy(true);
    void change
      .then(() => {
        if (done) setSent(done);
        return refreshNeeds();
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const popup = (start: "chat" | "item") =>
    card.threadId &&
    props.onPopup({
      threadId: card.threadId,
      environmentId: card.environmentId,
      title: card.chatName,
      ...(card.item ? { item: card.item } : {}),
      start,
    });

  const { source } = card;
  const need = source.kind === "need" ? source.need : null;
  const ask = askOf(card);
  // A question raised as one for a computer is too big for a card: it says so and opens the chat.
  const needsChat =
    need !== null &&
    need.where === "computer" &&
    (need.kind === "question" || need.kind === "approval");
  const options =
    need && !needsChat
      ? need.options.map((option) => ({ option, ...optionView(option, ask.rec ?? undefined) }))
      : [];
  const recShown = options.some((option) => option.recommended);
  const freeText =
    need !== null &&
    !needsChat &&
    need.batch === undefined &&
    need.deploy === undefined &&
    need.stalled !== true &&
    need.finding === undefined &&
    need.machineKey === undefined &&
    (need.item !== null || need.chatAsk !== undefined || need.question !== undefined);
  const tag = need ? needTag(need) : source.kind === "hotfix" ? "Hot fix" : null;
  const laterTarget = laterFor(card);

  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border border-l-4 bg-card px-3 py-2.5",
        TYPE_TONE[card.type].edge,
      )}
    >
      <span className="flex flex-wrap items-center gap-1">
        <span
          className={cn(
            "rounded-full px-1.5 text-2xs leading-4 font-semibold",
            TYPE_TONE[card.type].chip,
          )}
        >
          {NEED_TYPE_LABEL[card.type]}
        </span>
        {card.ticket ? (
          <span className="rounded-full bg-muted px-1.5 text-2xs leading-4 font-semibold text-muted-foreground">
            Ticket
          </span>
        ) : null}
        {tag && tag !== "Question" ? (
          <span className="text-2xs text-muted-foreground">{tag}</span>
        ) : null}
        {card.at ? (
          <span className="ms-auto text-2xs text-muted-foreground">{timeAgo(card.at, now)}</span>
        ) : null}
      </span>
      <p className="text-sm leading-snug font-semibold whitespace-pre-wrap">
        {needsChat ? (
          <span className="me-1 inline-flex items-center gap-1 text-guest-foreground">
            <MessageSquareIcon className="size-3.5" aria-hidden /> Needs the chat:
          </span>
        ) : null}
        {ask.what}
      </p>
      <NeedRelease release={need?.release} />
      {ask.why ? (
        <p className="text-xs leading-snug text-muted-foreground">
          <span className="font-semibold text-foreground">Why:</span> {ask.why}
        </p>
      ) : null}
      {ask.rec && (!recShown || needsChat) ? (
        <p className="text-xs leading-snug text-muted-foreground">
          <span className="font-semibold text-foreground">Recommended:</span> {ask.rec}
        </p>
      ) : null}

      {sent !== null ? (
        <p className="text-xs font-medium text-success">Sent: {sent}</p>
      ) : needsChat ? (
        <Button size="lg" className="h-11" onClick={() => popup("chat")}>
          Open the chat to answer
        </Button>
      ) : options.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {options.map((entry, index) => (
            <button
              key={entry.option}
              type="button"
              disabled={busy}
              onClick={() => need && run(answerNeed(need, entry.option), entry.label)}
              className={cn(
                "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm active:bg-muted disabled:opacity-60",
                entry.recommended && "border-success/60 bg-success/6",
              )}
            >
              <span className="inline-flex size-5 shrink-0 items-center justify-center rounded border text-xs text-muted-foreground">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">{entry.label}</span>
              {entry.recommended ? (
                <span className="shrink-0 text-2xs font-bold text-success">★ Recommended</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : need && !freeText && need.loginExpiry === undefined && need.machineKey === undefined ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => run(answerNeed(need, "got it"), "Got it")}
        >
          Got it
        </Button>
      ) : null}
      {freeText && sent === null ? (
        <ReplyBox
          busy={busy}
          placeholder="Or type an answer"
          onSend={(text) => need && run(answerNeed(need, text), text)}
        />
      ) : null}

      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs">
        {card.threadId ? (
          <button
            type="button"
            className="cursor-pointer underline underline-offset-2"
            onClick={() => popup("chat")}
          >
            Open chat
          </button>
        ) : null}
        {card.item && card.threadId ? (
          <button
            type="button"
            className="cursor-pointer underline underline-offset-2"
            onClick={() => popup("item")}
          >
            Open item
          </button>
        ) : null}
        {source.kind === "hotfix" ? (
          <button
            type="button"
            className="cursor-pointer underline underline-offset-2"
            onClick={() => links.open(source.ticket.app, source.ticket.id)}
          >
            Open ticket
          </button>
        ) : null}
        {laterTarget ? <LaterButton target={laterTarget} now={now} busy={busy} /> : null}
      </span>
    </div>
  );
}

/** What a card asks, why, and what the agent recommends. */
function askOf(card: NeedCard): {
  readonly what: string;
  readonly why: string | null;
  readonly rec: string | null;
} {
  const { source } = card;
  switch (source.kind) {
    case "need":
      return splitAsk(shortLinks(source.need.text), { why: source.need.why, rec: source.need.rec });
    case "hotfix":
      return {
        what: source.ticket.title,
        why: shortLinks(ticketNext(source.ticket).next),
        rec: null,
      };
    case "chat":
      return {
        what:
          source.chat.reason === "approval"
            ? "The chat is waiting for your approval."
            : "The chat asked you something.",
        why: null,
        rec: null,
      };
  }
}

/**
 * What Later snoozes for a card; null where nothing can be put off (an auditor finding, a check,
 * the shared logins' expiry).
 */
function laterFor(card: NeedCard): Parameters<typeof snooze>[0] | null {
  const { source } = card;
  if (source.kind === "need")
    return source.need.finding === undefined &&
      source.need.loginExpiry === undefined &&
      source.need.machineKey === undefined
      ? { need: source.need }
      : null;
  if (source.kind === "hotfix") return { ticket: { app: source.ticket.app, id: source.ticket.id } };
  // The row key the phone's Now uses for a waiting chat (rowSnoozeKey).
  if (source.kind === "chat")
    return {
      row: {
        key: `chat:${source.chat.key}`,
        rowAt: source.chat.at,
        title: source.chat.title,
        detail: source.chat.reason === "approval" ? "Approval" : "Question",
      },
    };
  return null;
}

/** Later: one tap puts it off for an hour; the arrow offers 3 hours or tomorrow morning. */
function LaterButton(props: {
  readonly target: Parameters<typeof snooze>[0];
  readonly now: Date;
  readonly busy: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const times = laterTimes(props.now);
  const put = (until: Date) => {
    setBusy(true);
    setChoosing(false);
    void snooze(props.target, until)
      .then(() => {
        toastManager.add({
          type: "success",
          title: `Later: ${backAt(until.toISOString(), props.now)}`,
        });
        return refreshNeeds();
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <span className="ms-auto flex items-center gap-1">
      {choosing
        ? times.slice(1).map((time) => (
            <Button
              key={time.label}
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => put(time.until)}
            >
              {time.label}
            </Button>
          ))
        : null}
      <span className="flex items-center rounded-md border">
        <button
          type="button"
          disabled={busy || props.busy}
          onClick={() => put(times[0]!.until)}
          className="flex min-h-8 cursor-pointer items-center gap-1 px-2 disabled:opacity-60"
        >
          <AlarmClockIcon className="size-3.5" aria-hidden /> Later
        </button>
        <button
          type="button"
          aria-label="More Later times"
          aria-expanded={choosing}
          onClick={() => setChoosing(!choosing)}
          className="flex min-h-8 cursor-pointer items-center border-s px-1.5"
        >
          <ChevronDownIcon className={cn("size-3.5", choosing && "rotate-180")} />
        </button>
      </span>
    </span>
  );
}

function ChatPicker(props: {
  readonly open: boolean;
  readonly chats: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly count: number;
  }>;
  readonly total: number;
  readonly selected: string | null;
  readonly onPick: (chat: string | null) => void;
  readonly onClose: () => void;
}) {
  const rows = [{ key: null, name: "All chats", count: props.total }, ...props.chats];
  return (
    <Sheet open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh]">
        <div className="flex flex-col gap-1.5 overflow-y-auto p-4 pb-safe">
          <h3 className="pb-1 text-base font-semibold">Show one chat</h3>
          {rows.map((row) => (
            <button
              key={row.key ?? "all"}
              type="button"
              aria-pressed={props.selected === row.key}
              onClick={() => props.onPick(row.key)}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-left text-sm active:bg-muted",
                props.selected === row.key && "border-primary bg-accent",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              <span className="text-xs text-muted-foreground">{row.count}</span>
            </button>
          ))}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/** What was put off with Later, soonest back first; Bring back returns one now. */
function SnoozedSheet(props: {
  readonly open: boolean;
  readonly now: Date;
  readonly later: ReadonlyArray<LaterNeed>;
  readonly tickets: ReadonlyArray<SnoozedTicket>;
  readonly rows: ReadonlyArray<RowSnooze>;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const bringBack = (change: Promise<unknown>) => {
    setBusy(true);
    void change
      .then(() => refreshNeeds())
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const entries = [
    ...props.later.map((need) => ({
      key: `need:${need.id}`,
      title: splitAsk(shortLinks(need.text)).what,
      where: chatLine(need.chat, need.app, need.item),
      until: need.until,
      // The hub's snooze ops take a time: now brings it back.
      back: () => snooze({ need }, new Date()),
    })),
    ...props.tickets.map((ticket) => ({
      key: `ticket:${ticket.id}`,
      title: `Hot fix · ${ticket.title}`,
      where: ticket.app,
      until: ticket.until,
      back: () => snooze({ ticket }, null),
    })),
    ...props.rows.map((row) => ({
      key: `row:${row.key}`,
      title: row.title,
      where: row.detail,
      until: row.until,
      back: () => snooze({ row }, null),
    })),
  ].toSorted((a, b) => a.until.localeCompare(b.until));
  return (
    <Sheet open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh]">
        <div className="flex flex-col gap-2 overflow-y-auto p-4 pb-safe">
          <h3 className="text-base font-semibold">Snoozed</h3>
          <p className="text-xs text-muted-foreground">
            Each comes back on its own at its time. Bring one back now if it can't wait.
          </p>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is snoozed.</p>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.key}
                className="flex items-center gap-2 rounded-lg border bg-card p-2.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 block text-sm font-medium">{entry.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[entry.where, backAt(entry.until, props.now)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => bringBack(entry.back())}
                >
                  Bring back
                </Button>
              </div>
            ))
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

const chatLine = (
  chat: string | null,
  app: string | null,
  item: { readonly number: number; readonly title: string } | null,
) =>
  [chat ?? app, item ? (item.number === 0 ? item.title : `#${item.number}`) : null]
    .filter(Boolean)
    .join(" · ");

function initials(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/);
  return (
    words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? "?").slice(0, 2)
  ).toUpperCase();
}
