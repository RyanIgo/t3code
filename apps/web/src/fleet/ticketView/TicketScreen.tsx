import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { chatHref, itemAddressFor, itemHref, linkClick } from "../fleetLinks";
import { snooze } from "../needs/needsData";
import { SnoozeButtons, TicketClose, TicketDetails } from "../phoneNow/NeedSheet";
import { closeTicket, handBackTicket, ticketNext } from "../phoneNow/phoneNowData";
import { failToast } from "../phoneNow/phoneParts";
import { refreshRepoPage, type RepoTicket, repoTicketView } from "../phoneRepos/phoneReposData";
import { useScreenNow } from "../useScreenNow";
import { cardInBrowser, openInBrowser, openLinksBeside } from "../workItems/browserBeside";
import { Linked } from "../workItems/LinkedText";
import { pillLabel, timeAgo, type WorkItem } from "../workItems/workItems";
import { ResponseArea } from "./ResponseArea";
import { latestTalk, type TalkEntry, ticketLines } from "./ticketScreen.logic";
import { useTicketTalk, useTicketWaiting } from "./useTicketChat";
import {
  dayLabel,
  itemName,
  type LastAnswer,
  lastAnswer,
  type WaitingAsk,
  webLinkLabel,
} from "./waiting.logic";
import { WaitingBlock } from "./WaitingBlock";
import { WriteBox } from "./WriteBox";

/**
 * Fleet fork: a ticket on one screen, top to bottom: what waits on Rigo, the ticket in three
 * lines, the conversation with its agent, and the full record folded. One column held to the left,
 * so it fits half a window with the app beside it; the phone shows the same in the same order.
 */
export function TicketScreen(props: {
  readonly ticket: RepoTicket;
  /** The ticket's chat, when a machine here has it. */
  readonly threadRef: ScopedThreadRef | null;
  readonly phone: boolean;
  /** The chat's browser stands beside this screen, so links and test screens open there. */
  readonly beside: boolean;
}) {
  const { ticket } = props;
  return (
    <div
      data-ticket-screen=""
      onClick={(event) => {
        if (props.beside) openLinksBeside(event, openInBrowser);
      }}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background scrollbar-gutter-both"
    >
      <div className={cn("flex max-w-3xl flex-col gap-4 p-4", props.phone && "gap-3 p-3 pb-10")}>
        {ticket.agent ? (
          <WithChat {...props} threadId={ticket.agent} />
        ) : (
          <>
            <NothingWaiting ticket={ticket} />
            <ThreeLines ticket={ticket} asks={[]} />
            <FullRecord ticket={ticket} />
          </>
        )}
      </div>
    </div>
  );
}

function WithChat(props: Parameters<typeof TicketScreen>[0] & { readonly threadId: string }) {
  const { ticket, threadId, threadRef, phone, beside } = props;
  const { asks, items, general, loaded, now } = useTicketWaiting(threadId, ticket);
  const all = general ? [...items, general] : items;
  const talk = useTicketTalk(threadId, threadRef, all);
  const { send } = talk;
  const answerTicket = send
    ? async (text: string, images: ReadonlyArray<string>) => {
        await send(ask ? `Re: ${ask.ask}\n${text}` : text, images);
        // The answer is with the agent already: a failed save here must not have him send it twice.
        await handBackTicket(ticket)
          .then(() => refreshRepoPage(ticket.app))
          .catch(failToast);
      }
    : undefined;
  const [picked, setPicked] = useState<string | null>(null);
  const turn = Math.max(
    0,
    asks.findIndex((ask) => ask.key === picked),
  );
  const ask = asks[turn];
  const environmentId = threadRef?.environmentId ?? ticket.agentChat?.environmentId ?? null;
  const card = ask?.card ?? null;
  const cardUrl = card?.preview ?? null;
  // The Work Items panel's own key, so the browser keeps its tab between the two.
  const cardKey = card && ask?.item ? `${ask.item.id}:${card.id}:${cardUrl ?? ""}` : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the chat's browser is another part of the window: it is told which card is on screen
  useEffect(() => {
    if (beside && loaded) cardInBrowser(threadId, cardKey, cardUrl, false);
  }, [beside, loaded, threadId, cardKey, cardUrl]);
  const asking = ask?.item && !ask.item.general ? ask.item : null;
  return (
    <>
      {ask ? (
        <WaitingBlock
          from={
            asking ? (
              <PlaceLink
                href={itemAddressFor(itemHref(threadId, environmentId, asking.number), phone)}
              >
                From Work Item #{asking.number}: {asking.title}
              </PlaceLink>
            ) : null
          }
          ask={ask}
          turn={turn}
          count={asks.length}
          onNext={() => setPicked(asks[(turn + 1) % asks.length]?.key ?? null)}
          environmentId={environmentId}
          phone={phone}
          onOpenScreen={beside ? (url) => cardInBrowser(threadId, cardKey, url, true) : undefined}
          places={
            <>
              {ask.item ? (
                <PlaceLink
                  href={itemAddressFor(
                    itemHref(threadId, environmentId, ask.item.general ? 0 : ask.item.number),
                    phone,
                  )}
                >
                  {ask.item.general ? "General question" : `Work Item ${itemName(ask.item)}`}
                </PlaceLink>
              ) : null}
              <ChatLink ticket={ticket} environmentId={environmentId} />
            </>
          }
        >
          <ResponseArea
            key={ask.key}
            ask={ask}
            threadId={threadId}
            onMessage={talk.send}
            onAnswer={answerTicket}
          />
        </WaitingBlock>
      ) : loaded ? (
        <NothingWaiting ticket={ticket} settled answered={lastAnswer(all)} now={now} />
      ) : (
        <p className="text-sm text-muted-foreground">Loading what's waiting on you…</p>
      )}
      <ThreeLines ticket={ticket} asks={asks}>
        <TicketItems
          items={items}
          threadId={threadId}
          environmentId={environmentId}
          phone={phone}
        />
      </ThreeLines>
      <Conversation
        entries={talk.entries}
        now={now}
        folded={phone}
        closed={ticket.state === "closed"}
        onSend={talk.send}
      />
      <FullRecord ticket={ticket} />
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

function ChatLink(props: { readonly ticket: RepoTicket; readonly environmentId: string | null }) {
  const { agent, agentChat } = props.ticket;
  const href = agent ? chatHref(agent, props.environmentId) : undefined;
  if (!href) return null;
  return (
    <PlaceLink href={href}>
      Ticket chat{agentChat?.machine ? ` on ${agentChat.machine}` : ""}
    </PlaceLink>
  );
}

/** One line when nothing waits on Rigo, with whose move it is. */
function NothingWaiting(props: {
  readonly ticket: RepoTicket;
  /** Its chat was read and asks nothing, whatever the ticket still says. */
  readonly settled?: boolean;
  readonly answered?: LastAnswer | null;
  readonly now?: Date;
}) {
  const { ticket, answered, now } = props;
  const state = props.settled && ticket.state === "you" ? "working" : ticket.state;
  if (state === "working" && answered && now)
    return (
      <div className="flex flex-col gap-0.5 rounded-xl border bg-muted/40 px-3.5 py-2.5 text-sm">
        <p>
          <span className="font-semibold">
            {answered.question ? "You answered" : "You decided"}: {answered.answer}
          </span>{" "}
          <span className="text-muted-foreground">· {dayLabel(answered.at, now)}</span>
        </p>
        {answered.question ? <p className="text-muted-foreground">{answered.question}</p> : null}
        <p>Nothing is waiting on you. It's the agent's move now.</p>
      </div>
    );
  const line =
    state === "closed"
      ? `This ticket is closed: ${ticket.outcome ?? "done"}.`
      : state === "you"
        ? `Waiting on you: ${ticketNext(repoTicketView(ticket)).next}`
        : `Nothing is waiting on you. ${
            state === "them"
              ? `The agent is waiting to hear back from ${ticket.who ?? "them"}.`
              : state === "working"
                ? "The agent is on it."
                : "No agent has started on it yet."
          }`;
  return <p className="rounded-xl border bg-muted/40 px-3.5 py-2.5 text-sm">{line}</p>;
}

function ThreeLines(props: {
  readonly ticket: RepoTicket;
  readonly asks: ReadonlyArray<WaitingAsk>;
  readonly children?: ReactNode;
}) {
  const lines = ticketLines(props.ticket, props.asks);
  return (
    <section aria-label="The ticket" className="flex flex-col gap-2.5 rounded-xl border p-3.5">
      <h2 className="text-base leading-snug font-semibold">{props.ticket.title}</h2>
      <dl className="grid gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[8.5rem_1fr]">
        {(
          [
            ["What was asked", lines.asked],
            ["Where it stands", lines.stands],
            ["Next", lines.next],
          ] as const
        ).map(([label, text]) => (
          <div key={label} className="contents">
            <dt className="text-xs leading-5 font-semibold text-muted-foreground">{label}</dt>
            <dd className="mb-1 min-w-0 sm:mb-0">
              <Linked text={text} label={webLinkLabel} />
            </dd>
          </div>
        ))}
      </dl>
      {props.children}
    </section>
  );
}

/** The ticket's own Work Items, each opening its item; finished ones are only counted. */
function TicketItems(props: {
  readonly items: ReadonlyArray<WorkItem>;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly phone: boolean;
}) {
  const kept = props.items.filter((item) => !item.stashed);
  const open = kept.filter((item) => item.status !== "done");
  const done = kept.length - open.length;
  if (kept.length === 0) return null;
  const href = (item?: number) =>
    itemAddressFor(itemHref(props.threadId, props.environmentId, item, true), props.phone);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-2.5 text-xs text-muted-foreground">
      Work on this ticket:
      {open.map((item) => (
        <PlaceLink key={item.id} href={href(item.number)}>
          {itemName(item)} {item.title} ·{" "}
          {pillLabel(item.summary.move, item.summary.wontDo, item.summary.toTest).toLowerCase()}
        </PlaceLink>
      ))}
      {done > 0 ? <PlaceLink href={href()}>{done} done</PlaceLink> : null}
    </div>
  );
}

function Fold(props: {
  readonly title: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <Collapsible render={<section className="rounded-xl border" />}>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-3.5 py-2 text-start text-sm font-semibold">
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
        {props.title}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className={cn("flex flex-col gap-3 border-t p-3.5", props.className)}>
          {props.children}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function Conversation(props: {
  readonly entries: ReadonlyArray<TalkEntry>;
  readonly now: Date;
  readonly folded: boolean;
  readonly closed: boolean;
  readonly onSend: ((text: string, images: ReadonlyArray<string>) => Promise<void>) | undefined;
}) {
  const { entries, onSend } = props;
  const [all, setAll] = useState(false);
  const latest = latestTalk(entries);
  const body = (
    <>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No messages yet.</p>
      ) : (
        (all ? entries : latest).map((entry) => (
          <Message key={entry.id} entry={entry} now={props.now} />
        ))
      )}
      {entries.length > latest.length ? (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
        >
          {all ? "Show only the latest" : `Show all ${entries.length} messages`}
        </Button>
      ) : null}
      {props.closed ? null : onSend ? (
        <WriteBox
          label="Message the agent"
          placeholder="Message the agent, or paste a screenshot…"
          sendLabel="Send"
          onSend={async (text, images) => {
            await onSend(text, images);
            toastManager.add({ type: "success", title: "Sent to the ticket's agent" });
          }}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          This ticket's chat is on a machine that isn't connected, so you can't message it here.
        </p>
      )}
    </>
  );
  if (props.folded) return <Fold title={`Conversation · ${entries.length}`}>{body}</Fold>;
  return (
    <section aria-label="Conversation" className="flex flex-col gap-3 rounded-xl border p-3.5">
      <h2 className="text-sm font-semibold">Conversation</h2>
      {body}
    </section>
  );
}

/** Longer than this, a message starts cut off with "Show the whole message". */
const LONG_MESSAGE = 700;

function Message(props: { readonly entry: TalkEntry; readonly now: Date }) {
  const { entry } = props;
  const [whole, setWhole] = useState(false);
  const long = entry.text.length > LONG_MESSAGE;
  const who = entry.who === "decided" ? "Decided" : entry.who === "agent" ? "Agent" : "You";
  return (
    <article
      className={cn(
        "rounded-lg border px-3 py-2 text-sm",
        entry.who === "decided" && "border-success/40 bg-success/6",
        entry.who === "you" && "bg-muted/50",
      )}
    >
      <p className="mb-0.5 text-xs font-medium text-muted-foreground">
        {who} · {dayLabel(entry.at, props.now)}
      </p>
      <div className={cn(long && !whole && "max-h-40 overflow-hidden mask-b-from-60%")}>
        <ChatMarkdown text={entry.text} cwd={undefined} className="text-sm text-foreground" />
      </div>
      {long ? (
        <button
          type="button"
          aria-expanded={whole}
          onClick={() => setWhole((value) => !value)}
          className="mt-1 cursor-pointer text-xs font-medium text-info hover:underline"
        >
          {whole ? "Show less" : "Show the whole message"}
        </button>
      ) : null}
    </article>
  );
}

/** Everything written down about the ticket, folded: the only place its number shows. */
function FullRecord(props: { readonly ticket: RepoTicket }) {
  const { ticket } = props;
  const now = useScreenNow();
  const [busy, setBusy] = useState(false);
  const after = (change: Promise<unknown>, title: string) => {
    setBusy(true);
    void change
      .then(() => refreshRepoPage(ticket.app))
      .then(() => toastManager.add({ type: "success", title }))
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <Fold
      title={`Full record: what ${ticket.who ?? "they"} said, what the agent did, links`}
      className="gap-4"
    >
      <TicketDetails ticket={repoTicketView(ticket)} now={now} record />
      <p className="text-xs text-muted-foreground">
        Ticket {ticket.id} · opened {timeAgo(ticket.createdAt, now)} · updated{" "}
        {timeAgo(ticket.updatedAt, now)}
      </p>
      {ticket.state === "closed" ? null : (
        <>
          <SnoozeButtons
            now={now}
            busy={busy}
            onSnooze={(until) => after(snooze({ ticket }, until), "Ticket snoozed")}
          />
          <TicketClose
            busy={busy}
            onClose={(outcome) => after(closeTicket(ticket, outcome), `Ticket closed: ${outcome}`)}
          />
        </>
      )}
    </Fold>
  );
}
