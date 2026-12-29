import { useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, use, useEffect, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";

import { chatTicketOf } from "../chatPage/chatTicket";
import { chatHref, linkClick } from "../fleetLinks";
import { needsOfChat, useNeeds } from "../needs/needsData";
import { useRepoPage } from "../phoneRepos/phoneReposData";
import { Tip } from "../TipButton";
import { useRepoLinks } from "../useRepoLinks";
import { useScreenNow } from "../useScreenNow";
import { askButton, itemPageLink } from "../ticketView/askButton.logic";
import { FeedbackForm } from "../ticketView/FeedbackForm";
import {
  dayLabel,
  feedbackOn,
  feedbackText,
  itemName,
  type WaitingAsk,
  waitingAsks,
  webLinkLabel,
} from "../ticketView/waiting.logic";
import { CardTurnContext } from "../workItems/cardTurn";
import { Linked } from "../workItems/LinkedText";
import { imageUrl, openComments, type WorkItem } from "../workItems/workItems";
import { changeWorkItems } from "../workItems/workItemsStore";
import { AnswerStack } from "./AnswerStack";
import { itemLines, itemThread, plainStart, type ThreadEntry } from "./itemScreen.logic";
import { useReleaseFlag } from "../releaseFlags";
import { ITEM_ONLY_FLAG } from "../workItems/itemOnlyFlag";
import { TestingSection } from "./Testing";
import { itemTesting } from "./testing.logic";
import { CharterPlace, ContextSlots, ItemArtifacts, ItemHelper } from "./WorkSlotFolds";
import { withoutOwnPlace } from "./workSlots.logic";

/** What one item waits on Rigo for; its own name is left off, since it is the screen's subject. */
function useItemWaiting(threadId: string, item: WorkItem, now: Date): ReadonlyArray<WaitingAsk> {
  const needs = needsOfChat(useNeeds(), threadId).needs.filter((need) => need.item?.id === item.id);
  const own = `${itemName(item)}: `;
  return waitingAsks({
    items: [item],
    asks: null,
    needs,
    ticket: null,
    now,
  }).map((ask) => ({
    ...ask,
    ask: ask.ask.startsWith(own) ? ask.ask.slice(own.length) : ask.ask,
    // Only what the agent wrote: the summary and thread above already say what's on record.
    why: ask.card ? (ask.card.why ?? ask.card.changes ?? null) : ask.why,
    background: withoutOwnPlace((ask.card ?? ask.need)?.background ?? [], item),
  }));
}

/**
 * Fleet fork: a Work Item as a short brief, the same on the computer and the phone: what was
 * asked, where it stands and what's next; the thread, opened at its newest; and at the bottom,
 * always in view, the question in focus with its answer buttons, or a box to write in.
 */
export function ItemScreen(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly app: string | null;
  readonly phone: boolean;
  /** Its status and menu, each screen's own. */
  readonly status: ReactNode;
  readonly menu: ReactNode;
  /** The box to write to the agent in while nothing waits on him. */
  readonly box: ReactNode;
  /** Records a change; the phone also hands the item over at once. */
  readonly onResult: (test: string, outcome: "pass" | "fail") => void;
  readonly history: { readonly failed: boolean; readonly retry: () => void };
  readonly onOpenScreen?: ((url: string) => void) | undefined;
  readonly onScreenshot?: (() => Promise<string | null>) | undefined;
  readonly onSaved?: (() => Promise<unknown>) | undefined;
  /** More to do about the ask in focus, under its answer. */
  readonly renderUnderAsk?: ((ask: WaitingAsk) => ReactNode) | undefined;
}) {
  const { item, threadId, phone } = props;
  const now = useScreenNow();
  const asks = useItemWaiting(threadId, item, now);
  const sketches = useNeeds().review;
  const page = itemPageLink(item, sketches ?? []);
  const buttonOf = (entry: WaitingAsk) => askButton(entry, page);
  const [picked, setPicked] = useState<string | null>(null);
  const turn = Math.max(
    0,
    asks.findIndex((ask) => ask.key === picked),
  );
  const ask = asks[turn];
  const cardTurn = use(CardTurnContext);
  const onTurn = cardTurn?.onTurn;
  const place = ask?.card ? openComments(item).findIndex((card) => card.id === ask.card?.id) : -1;
  const shown = cardTurn?.turn ?? place;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser beside the item is another part of the window: it is told which card is in focus
  useEffect(() => {
    if (place >= 0 && place !== shown) onTurn?.(place);
  }, [place, shown, onTurn]);
  const folds = useFolds(item.id, ask === undefined);
  const waitingOpen = folds.open("waiting");
  const itemOnly = useReleaseFlag(ITEM_ONLY_FLAG);
  const answers = ask ? (
    <AnswerStack
      flow
      inSlot
      asks={asks}
      turn={turn}
      onFocus={setPicked}
      threadId={threadId}
      environmentId={props.environmentId}
      phone={phone}
      box={props.box}
      onOpenScreen={props.onOpenScreen}
      onScreenshot={props.onScreenshot}
      onSaved={props.onSaved}
      renderUnderAsk={props.renderUnderAsk}
      buttonOf={buttonOf}
    />
  ) : null;
  const story = (
    <Fold
      title="The story"
      line={storyLine(item)}
      open={folds.open("story")}
      onToggle={() => folds.toggle("story")}
    >
      <Brief item={item} asks={asks} phone={phone} />
    </Fold>
  );
  const testing = !item.general ? (
    <div className="px-3.5 py-2.5">
      <TestingSection
        item={item}
        now={now}
        open={folds.open("testing")}
        onToggle={() => folds.toggle("testing")}
      />
    </div>
  ) : null;
  const progress = (
    <Fold
      title="Progress"
      line={itemLines(item, asks).stands}
      open={folds.open("progress")}
      onToggle={() => folds.toggle("progress")}
    >
      <Thread key={item.id} {...props} now={now} flow />
    </Fold>
  );
  const renderFold = (key: FoldKey, title: string, line: string, body: ReactNode) => (
    <Fold
      key={key}
      title={title}
      line={line}
      open={folds.open(key)}
      onToggle={() => folds.toggle(key)}
    >
      {body}
    </Fold>
  );
  if (itemOnly) {
    const tested = itemTesting(item);
    const hasTesting = !item.general && (tested.proofs.length > 0 || tested.review.length > 0);
    return (
      <div
        data-item-screen=""
        data-item-only=""
        className="group/item flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto bg-background text-sm"
      >
        <ItemHeader {...props}>
          <ItemHelper item={item} threadId={threadId} environmentId={props.environmentId} />
        </ItemHeader>
        <div className="flex shrink-0 flex-col divide-y border-b">
          <ItemArtifacts
            item={item}
            threadId={threadId}
            onOpenScreen={props.onOpenScreen}
            renderFold={renderFold}
          />
          {answers ? (
            <Fold
              title={`Waiting on you · ${asks.length}`}
              line=""
              hot
              open={waitingOpen}
              onToggle={() => folds.toggle("waiting")}
            >
              <div className="-mx-3.5 -mb-3">{answers}</div>
            </Fold>
          ) : null}
          <Fold
            title="Progress"
            line={itemLines(item, asks).stands}
            open={folds.open("progress")}
            onToggle={() => folds.toggle("progress")}
          >
            <div className="-mx-3.5 -mb-3 flex flex-col divide-y border-t">
              {hasTesting ? (
                <div className="px-3.5 py-2.5">
                  <TestingSection
                    item={item}
                    now={now}
                    open={folds.open("testing")}
                    onToggle={() => folds.toggle("testing")}
                  />
                </div>
              ) : null}
              <Thread key={item.id} {...props} now={now} flow />
            </div>
          </Fold>
        </div>
        {ask && waitingOpen ? null : <div className="shrink-0 px-3.5 py-2.5">{props.box}</div>}
      </div>
    );
  }
  return (
    <div
      data-item-screen=""
      className="group/item flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto bg-background text-sm"
    >
      <ItemHeader {...props} />
      <div className="shrink-0 border-b">
        <Fold
          title={asks.length > 0 ? `Waiting on you · ${asks.length}` : "Waiting on you"}
          line={asks.length > 0 ? "" : "Nothing right now"}
          hot={asks.length > 0}
          open={waitingOpen}
          onToggle={() => folds.toggle("waiting")}
        >
          {answers ? (
            <div className="-mx-3.5 -mb-3">{answers}</div>
          ) : (
            <p className="text-xs text-muted-foreground">Nothing is waiting on you here.</p>
          )}
        </Fold>
      </div>
      <div className="flex shrink-0 flex-col divide-y border-b">
        <Fold
          title="The item"
          line={ask ? itemLines(item, asks).stands : `Next: ${itemLines(item, asks).next}`}
          open={folds.open("item")}
          onToggle={() => folds.toggle("item")}
        >
          <div className="-mx-3.5 -mb-3 flex flex-col divide-y border-t">
            {story}
            {testing}
            {progress}
          </div>
        </Fold>
        <ContextSlots
          item={item}
          threadId={threadId}
          environmentId={props.environmentId}
          onOpenScreen={props.onOpenScreen}
          renderFold={renderFold}
        />
      </div>
      {ask && waitingOpen ? null : <div className="shrink-0 px-3.5 py-2.5">{props.box}</div>}
    </div>
  );
}

/** The item's title, where it belongs, its status and menu; `children` under the place line. */
function ItemHeader(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly app: string | null;
  readonly phone: boolean;
  readonly status: ReactNode;
  readonly menu: ReactNode;
  readonly children?: ReactNode;
}) {
  const { item, phone } = props;
  return (
    <header
      className={cn(
        "flex shrink-0 flex-col gap-1 border-b px-3.5 py-2.5",
        phone && "group-has-[textarea:focus]/item:hidden",
      )}
    >
      <div className={cn("flex gap-2", phone ? "flex-wrap items-center" : "items-start")}>
        <div className={cn("min-w-0 flex-1", phone && "contents")}>
          <h2
            className={cn(
              "text-base leading-snug font-semibold",
              phone && "line-clamp-2 basis-full",
            )}
          >
            {item.title}
            {item.urgent ? (
              <span className="ms-1.5 text-xs font-semibold text-destructive">urgent</span>
            ) : null}
          </h2>
          <PlaceLine {...props} />
          {props.children}
        </div>
        {props.status}
        {props.menu}
      </div>
    </header>
  );
}

/** Which Work Item this is, and the ticket and chat it belongs to, each a link. */
function PlaceLine(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly app: string | null;
  readonly phone: boolean;
}) {
  const threads = useVisibleThreadShells();
  const chat = threads.find((thread) => thread.id === props.threadId)?.title;
  const href = chatHref(props.threadId, props.environmentId);
  return (
    <p className={cn("text-xs text-muted-foreground", props.phone && "min-w-0 flex-1 truncate")}>
      Work Item #{props.item.number}
      <CharterPlace
        item={props.item}
        threadId={props.threadId}
        environmentId={props.environmentId}
      />
      {props.app ? <TicketPlace app={props.app} threadId={props.threadId} /> : null}
      {chat ? (
        <>
          {" · Chat: "}
          {href ? <PlaceLink href={href}>{chat}</PlaceLink> : chat}
        </>
      ) : null}
    </p>
  );
}

function TicketPlace(props: { readonly app: string; readonly threadId: string }) {
  const links = useRepoLinks();
  const page = useRepoPage(props.app);
  const ticket = page ? chatTicketOf(page, props.threadId, links.href) : null;
  if (!ticket) return null;
  return (
    <>
      {" · Ticket: "}
      <PlaceLink href={ticket.href}>{ticket.title}</PlaceLink>
    </>
  );
}

function PlaceLink(props: { readonly href: string; readonly children: ReactNode }) {
  const router = useRouter();
  return (
    <a
      href={props.href}
      onClick={linkClick(() => router.history.push(props.href))}
      className="text-info underline-offset-2 hover:underline"
    >
      {props.children}
    </a>
  );
}

/** Asked, Where it stands, Next: bullets where the agent wrote several, cut short until tapped. */
function Brief(props: {
  readonly item: WorkItem;
  readonly asks: ReadonlyArray<WaitingAsk>;
  readonly phone: boolean;
}) {
  const [whole, setWhole] = useState(false);
  const { asked, stands, next, stale } = itemLines(props.item, props.asks);
  return (
    <dl
      aria-label="Summary"
      onClick={() => setWhole(true)}
      className={cn(
        "grid gap-x-3 gap-y-1",
        props.phone ? "grid-cols-[4rem_1fr]" : "grid-cols-[6.5rem_1fr]",
      )}
    >
      {(
        [
          ["Asked", asked],
          [props.phone ? "Stands" : "Where it stands", stands],
          ["Next", next],
        ] as const
      ).map(([label, text]) => {
        const lines = text.split("\n").filter((line) => line.trim() !== "");
        return (
          <div key={label} className="contents">
            <dt className="text-xs leading-5 font-semibold text-muted-foreground">{label}</dt>
            <dd
              className={cn(
                "min-w-0",
                !whole && (props.phone ? "line-clamp-2" : "line-clamp-3"),
                label === "Next" && "font-medium",
              )}
            >
              {lines.length > 1 ? (
                <ul className="list-disc ps-4">
                  {lines.map((line) => (
                    <li key={line}>
                      <Linked text={line} label={webLinkLabel} />
                    </li>
                  ))}
                </ul>
              ) : (
                <Linked text={text} label={webLinkLabel} />
              )}
            </dd>
          </div>
        );
      })}
      {stale ? (
        <p className="col-span-2 text-xs text-muted-foreground">
          You wrote after this; the agent updates it at its next check-in.
        </p>
      ) : null}
    </dl>
  );
}

/** How many entries show at first; the rest are one tap away. */
const RECENT = 6;

function Thread(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly phone: boolean;
  readonly onSaved?: (() => Promise<unknown>) | undefined;
  readonly now: Date;
  readonly history: { readonly failed: boolean; readonly retry: () => void };
  readonly onResult: (test: string, outcome: "pass" | "fail") => void;
  /** In a fold of the page's one scroll, not a scroll box of its own. */
  readonly flow?: boolean;
}) {
  const { item, now } = props;
  const [all, setAll] = useState(false);
  const entries = itemThread(item);
  const hidden = all ? 0 : Math.max(0, entries.length - RECENT);
  return (
    // Reversed, so it opens at its newest entry and stays there as new ones arrive.
    <section
      aria-label="Thread"
      className={cn(
        "flex flex-col-reverse px-3.5 py-3",
        !props.flow && "min-h-24 flex-1 overflow-y-auto",
      )}
    >
      <div className="mb-auto flex max-w-3xl flex-col gap-2.5">
        {props.history.failed ? (
          <p className="text-muted-foreground">
            Couldn't load the history.{" "}
            <button
              type="button"
              onClick={props.history.retry}
              className="cursor-pointer font-medium underline hover:text-foreground"
            >
              Retry
            </button>
          </p>
        ) : (item.hiddenComments ?? 0) > 0 ? (
          <p className="text-muted-foreground">Loading the history…</p>
        ) : entries.length === 0 ? (
          <p className="text-muted-foreground">
            Nothing yet. Your messages and the agent's show here.
          </p>
        ) : null}
        {hidden > 0 ? (
          <Button size="xs" variant="outline" className="self-center" onClick={() => setAll(true)}>
            Earlier ({hidden})
          </Button>
        ) : null}
        {entries.slice(hidden).map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            now={now}
            phone={props.phone}
            onResult={props.onResult}
            onFeedback={async (text) => {
              const about = entry.kind === "said" ? entry.text : "";
              await changeWorkItems(props.threadId, feedbackOn(item, about, text));
              await props.onSaved?.();
              toastManager.add({ type: "success", title: "Feedback sent" });
            }}
          />
        ))}
      </div>
    </section>
  );
}

function EntryRow(props: {
  readonly entry: ThreadEntry;
  readonly now: Date;
  readonly phone: boolean;
  readonly onResult: (test: string, outcome: "pass" | "fail") => void;
  readonly onFeedback: (text: string) => Promise<void>;
}) {
  const [feedback, setFeedback] = useState(false);
  const { entry, now } = props;
  const when = entry.at ? ` · ${dayLabel(entry.at, now)}` : "";
  if (entry.kind === "updates") return <UpdatesRow lines={entry.lines} now={now} />;
  if (entry.kind === "decided")
    return (
      <article className="rounded-lg border border-success/40 bg-success/6 px-3 py-2">
        <p className="mb-0.5 text-xs font-medium text-success-foreground">Decided{when}</p>
        {entry.question ? (
          <Tip tip={entry.question}>
            <p className="truncate text-muted-foreground">{entry.question}</p>
          </Tip>
        ) : null}
        <div className={cn(entry.question && "font-medium")}>
          <Message text={entry.text} phone={props.phone} />
        </div>
      </article>
    );
  if (entry.kind === "result") {
    const other = entry.outcome === "pass" ? "fail" : "pass";
    const { testId } = entry;
    return (
      <article className="ms-8 max-w-[85%] self-end rounded-xl border bg-muted/60 px-3 py-2">
        <p className="mb-0.5 text-xs font-medium text-muted-foreground">
          You{when} ·{" "}
          <span
            className={cn(
              "font-semibold",
              entry.outcome === "pass" ? "text-success-foreground" : "text-destructive",
            )}
          >
            {entry.outcome === "pass" ? "Passed" : "Needs changes"}
          </span>
        </p>
        {entry.test ? <p className="line-clamp-2 text-muted-foreground">{entry.test}</p> : null}
        {entry.text ? <Message text={entry.text} phone={props.phone} /> : null}
        <Pictures ids={entry.images} />
        {entry.current && testId ? (
          <button
            type="button"
            onClick={() => props.onResult(testId, other)}
            className="mt-1 cursor-pointer text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            Change to {other === "fail" ? "needs changes" : other}
          </button>
        ) : null}
      </article>
    );
  }
  const you = entry.who === "you";
  return (
    <article
      className={cn(
        "max-w-[85%] rounded-xl border px-3 py-2",
        you ? "ms-8 self-end bg-muted/60" : "me-8 self-start bg-card",
      )}
    >
      <div className="mb-0.5 flex items-center gap-3 text-xs font-medium text-muted-foreground">
        <span className="min-w-0 flex-1">
          {entry.id === "asked" ? entry.label : `${you ? "You" : "Agent"}${when}`}
          {entry.label && entry.id !== "asked" ? ` · ${entry.label}` : null}
        </span>
        {you || feedback ? null : (
          <button
            type="button"
            onClick={() => setFeedback(true)}
            className="cursor-pointer underline-offset-2 hover:text-foreground hover:underline"
          >
            Feedback
          </button>
        )}
      </div>
      {entry.text ? <Message text={entry.text} phone={props.phone} /> : null}
      <Pictures ids={entry.images} />
      {feedback ? (
        <div className="mt-2 border-t pt-2">
          <FeedbackForm
            onCancel={() => setFeedback(false)}
            onSend={async (short, note) => {
              await props.onFeedback(feedbackText(short, note));
              setFeedback(false);
            }}
          />
        </div>
      ) : null}
    </article>
  );
}

function UpdatesRow(props: {
  readonly lines: ReadonlyArray<{
    readonly id: string;
    readonly at: string;
    readonly text: string;
  }>;
  readonly now: Date;
}) {
  const [open, setOpen] = useState(false);
  const { lines, now } = props;
  return (
    <div className="text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex cursor-pointer items-center gap-1 hover:text-foreground"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        {lines.length === 1 ? "1 update" : `${lines.length} updates`} ·{" "}
        {dayLabel(lines.at(-1)?.at ?? "", now)}
      </button>
      {open ? (
        <ul className="mt-1 ms-1.5 flex flex-col gap-1 border-s ps-3">
          {lines.map((line) => (
            <li key={line.id}>
              {dayLabel(line.at, now)}: <Linked text={line.text} label={webLinkLabel} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** About how much text fits on two lines of a message. */
const TWO_LINES = { phone: 90, computer: 190 };

/** A message over two lines folds to its first until he asks for more. */
function Message(props: { readonly text: string; readonly phone: boolean }) {
  const { text } = props;
  const [whole, setWhole] = useState(false);
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const long = text.length > TWO_LINES[props.phone ? "phone" : "computer"] || lines.length > 2;
  const toggle = (
    <button
      type="button"
      aria-expanded={whole}
      onClick={() => setWhole((value) => !value)}
      className="shrink-0 cursor-pointer text-xs leading-5 font-medium text-info hover:underline"
    >
      {whole ? "less" : "more"}
    </button>
  );
  if (long && !whole)
    return (
      <div className="flex items-baseline gap-2">
        <p className="min-w-0 truncate">
          <Linked text={plainStart(lines[0] ?? "")} label={webLinkLabel} />
        </p>
        {toggle}
      </div>
    );
  return (
    <>
      <ChatMarkdown text={text} cwd={undefined} className="text-sm text-foreground" />
      {long ? toggle : null}
    </>
  );
}

function Pictures(props: { readonly ids: ReadonlyArray<string> }) {
  if (props.ids.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {props.ids.map((id) => (
        <a key={id} href={imageUrl(id)} target="_blank" rel="noreferrer">
          <img src={imageUrl(id)} alt="" className="h-16 max-w-28 rounded-md border object-cover" />
        </a>
      ))}
    </div>
  );
}

export type FoldKey =
  | "story"
  | "testing"
  | "progress"
  | "waiting"
  | "item"
  | "charter"
  | "pages"
  | "crew";
const FOLDS_KEY = (itemId: string) => `fleet:item-folds:${itemId}`;

function readFolds(itemId: string): Partial<Record<FoldKey, boolean>> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FOLDS_KEY(itemId)) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    // Waiting on you opens by itself whenever something waits; a close lasts this visit only.
    const { waiting: _waiting, ...kept } = saved as Partial<Record<FoldKey, boolean>>;
    return kept;
  } catch {
    return {};
  }
}

/**
 * Which folds he opened, per item, kept across visits. Progress opens by itself while nothing
 * waits on him, since then it is the news.
 */
function useFolds(itemId: string, nothingWaits: boolean) {
  const [all, setAll] = useState<Record<string, Partial<Record<FoldKey, boolean>>>>({});
  const mine = all[itemId] ?? readFolds(itemId);
  const open = (key: FoldKey) =>
    mine[key] ?? ((key === "progress" && nothingWaits) || (key === "waiting" && !nothingWaits));
  const toggle = (key: FoldKey) => {
    const next = { ...mine, [key]: !open(key) };
    setAll((was) => ({ ...was, [itemId]: next }));
    try {
      localStorage.setItem(FOLDS_KEY(itemId), JSON.stringify(next));
    } catch {
      // A full or blocked storage only forgets the folds.
    }
  };
  return { open, toggle };
}

/** "Asked · 2 decisions": what The story holds, in a line. */
function storyLine(item: WorkItem): string {
  const decided = item.comments.filter((comment) => comment.kind === "decided").length;
  return decided === 0 ? "Asked" : `Asked · ${decided} decision${decided === 1 ? "" : "s"}`;
}

/** One section of the item, folded to a line; a real heading, so Tab and a reader find it. */
function Fold(props: {
  readonly title: string;
  readonly line: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
  /** Something waits on him in it: its title in the warning color. */
  readonly hot?: boolean;
}) {
  return (
    <section aria-label={props.title}>
      <h3>
        <button
          type="button"
          aria-expanded={props.open}
          onClick={props.onToggle}
          className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-1.5 px-3.5 text-start text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0", props.open && "rotate-90")}
          />
          <span
            className={cn(
              "shrink-0 font-semibold",
              props.hot ? "text-warning-foreground" : "text-foreground",
            )}
          >
            {props.title}
          </span>
          <span className="min-w-0 truncate">{props.line}</span>
        </button>
      </h3>
      {props.open ? <div className="px-3.5 pb-3">{props.children}</div> : null}
    </section>
  );
}
