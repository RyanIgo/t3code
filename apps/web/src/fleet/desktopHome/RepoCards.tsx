import { useRouter } from "@tanstack/react-router";
import {
  CircleCheckBigIcon,
  Maximize2Icon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { chatHref, linkClick } from "../fleetLinks";
import { TicketClose, TicketDetails } from "../phoneNow/NeedSheet";
import { closeTicket } from "../phoneNow/phoneNowData";
import { failToast, useOpenChat } from "../phoneNow/phoneParts";
import {
  type Agent,
  agentChat,
  agentLine,
  type RepoPage,
  type RepoTicket,
  refreshRepoPage,
  repoTicketView,
  startAgentLink,
} from "../phoneRepos/phoneReposData";
import { ALL_TICKETS, useRepoTicket } from "../phoneRepos/RepoTicketPanel";
import { settle } from "../settle";
import { type ItemsMeta, timeAgo, type WorkItem } from "../workItems/workItems";
import { ItemGroups } from "../workItems/WorkItemsPanel";
import { useWorkItems } from "../workItems/workItemsStore";
import { usePinnedChats } from "../sidebar/pinnedChats";
import { useOpenItem } from "./desktopParts";
import {
  CARD_STATUS,
  type CardInput,
  type CardStatus,
  cardStatus,
  cardSummary,
  lastActive,
  summaryStatus,
} from "./repoCards.logic";
import { agentGlance } from "./repoGlance.logic";
import { WordChips } from "../needs/OneList";
import { asksIn, groupPart, type ListGroup, type ListRepo } from "../needs/oneList.logic";
import {
  AGENT_STATUS_WORD,
  type AgentStatus,
  agentStatus,
  ONE_AGENT_STATUS_FLAG,
} from "../agentStatus";
import { useReleaseFlag } from "../releaseFlags";

export interface ChatData {
  readonly items: ReadonlyArray<WorkItem>;
  readonly meta: ItemsMeta;
  readonly loaded: boolean;
}

/** The chats whose Work Items the cards read: each agent's live chat and each open ticket's. */
export function cardThreadIds(page: RepoPage, nowMs: number): ReadonlyArray<string> {
  return [
    ...new Set([
      ...page.roster.flatMap((agent) => {
        const chat = agentChat(agent, nowMs);
        return chat ? [chat.threadId] : [];
      }),
      ...page.tickets.flatMap((ticket) =>
        ticket.state !== "closed" && ticket.agent ? [ticket.agent] : [],
      ),
    ]),
  ];
}

interface PreviewChat {
  readonly threadId: string;
  readonly environmentId: string | null;
}

/** One card: an agent or a ticket, said the same way. */
interface Card {
  readonly key: string;
  readonly title: string;
  readonly status: CardStatus;
  /** Its status by the one agent status rule; null with that flag off. */
  readonly one: AgentStatus | null;
  readonly summary: string;
  readonly lastActive: string | null;
  readonly chat: PreviewChat | null;
  readonly ticket: RepoTicket | null;
  /** An agent with no live chat: Start chat instead of Preview. */
  readonly start: string | null;
  /** Its part of the one waiting-on-you list (with that list on). */
  readonly waiting: ListGroup | null;
}

/** A card's part of the one list for its status; undefined with the list off. */
function listedOf(list: ListRepo | null, key: string) {
  if (!list) return { part: null, listed: undefined };
  const part = groupPart(list, key);
  const first = part?.entries.find((entry) => entry.word !== "test") ?? null;
  return {
    part,
    listed: {
      asks: part ? asksIn(part) : 0,
      tests: part?.words.test ?? 0,
      first: first?.text ?? null,
    },
  };
}

const ONE_TONE: Record<AgentStatus, string> = {
  you: "bg-guest/15 text-guest-foreground",
  working: "bg-info/12 text-info-foreground",
  idle: "bg-muted text-muted-foreground",
  stopped: "border border-dashed text-muted-foreground",
};

const STATUS_TONE: Record<CardStatus, string> = {
  you: "bg-guest/15 text-guest-foreground",
  test: "bg-success/12 text-success-foreground",
  working: "bg-info/12 text-info-foreground",
  idle: "bg-muted text-muted-foreground",
};

/** What the hub's machines report about a ticket's chat, wherever the page lists it. */
function chatFacts(page: RepoPage, threadId: string) {
  const reported = [...page.roster.flatMap((agent) => agent.chats), ...(page.support ?? [])].find(
    (chat) => chat.threadId === threadId,
  );
  if (reported) return reported;
  const other = page.otherChats?.find((chat) => chat.threadId === threadId);
  return other
    ? {
        state: other.working ? "working" : "idle",
        waitingFor: null,
        on: null,
        next: null,
        ask: null,
      }
    : null;
}

function agentCard(
  page: RepoPage,
  agent: Agent,
  data: ReadonlyMap<string, ChatData>,
  now: Date,
  list: ListRepo | null,
  oneStatus: boolean,
) {
  const key = `agent:${agent.role}`;
  const { part, listed } = listedOf(list, key);
  const chat = agentChat(agent, now.getTime());
  const read = chat ? data.get(chat.threadId) : undefined;
  const glance = read?.loaded ? agentGlance(read.items, read.meta, now) : null;
  const input: CardInput = {
    chatState: chat?.state ?? null,
    waitingFor: chat?.waitingFor ?? null,
    on: chat?.on ?? null,
    next: chat?.next ?? null,
    ask: chat?.ask ?? null,
    ticketState: null,
    ticketIssue: null,
    glance,
    ...(listed ? { listed } : {}),
  };
  const one = oneStatus ? agentStatus(chat, listed ? listed.asks : null) : null;
  const status = one
    ? summaryStatus(one, listed?.tests ?? glance?.counts.test ?? 0)
    : cardStatus(input);
  return {
    key,
    waiting: part,
    title: agent.name,
    status,
    one,
    summary: chat
      ? cardSummary(input, status)
      : one === "stopped"
        ? "Start a chat to give it work."
        : agentLine(agent, now.getTime()),
    lastActive: lastActive(read?.items ?? [], [glance?.lastCheckIn, chat?.activeAt]),
    chat: chat ? { threadId: chat.threadId, environmentId: chat.environmentId ?? null } : null,
    ticket: null,
    start: chat ? null : startAgentLink(page, agent),
  } satisfies Card;
}

function ticketCard(
  page: RepoPage,
  ticket: RepoTicket,
  data: ReadonlyMap<string, ChatData>,
  now: Date,
  list: ListRepo | null,
  oneStatus: boolean,
) {
  const { part, listed } = listedOf(list, `ticket:${ticket.id}`);
  const facts = ticket.agent ? chatFacts(page, ticket.agent) : null;
  const read = ticket.agent ? data.get(ticket.agent) : undefined;
  const glance = read?.loaded ? agentGlance(read.items, read.meta, now) : null;
  const input: CardInput = {
    chatState: facts?.state ?? null,
    waitingFor: ticket.waitingFor ?? facts?.waitingFor ?? null,
    on: facts?.on ?? null,
    next: facts?.next ?? null,
    ask: facts?.ask ?? null,
    ticketState: ticket.state,
    ticketIssue: ticket.summary?.issue ?? null,
    glance,
    ...(listed ? { listed } : {}),
  };
  const one = oneStatus ? agentStatus(facts, listed ? listed.asks : null) : null;
  const status = one
    ? summaryStatus(one, listed?.tests ?? glance?.counts.test ?? 0)
    : cardStatus(input);
  const said = cardSummary(input, status);
  return {
    key: `ticket:${ticket.id}`,
    waiting: part,
    title: `${ticket.id} · ${ticket.title}`,
    status,
    one,
    summary: ticket.who ? `Asked by ${ticket.who}. ${said}` : said,
    lastActive: lastActive(read?.items ?? [], [
      ticket.updatedAt,
      glance?.lastCheckIn,
      ticket.messages?.at(-1)?.at,
      ticket.agentChat?.activeAt,
    ]),
    chat: ticket.agent
      ? { threadId: ticket.agent, environmentId: ticket.agentChat?.environmentId ?? null }
      : null,
    ticket,
    start: null,
  } satisfies Card;
}

/** Tickets shown before See all. */
const TICKETS_SHOWN = 3;

/**
 * Fleet fork: the repo page's Agents and Tickets as one kind of card: status, a one-line
 * summary, Last active and Preview. A ticket is an agent: its card opens the same preview, kept in
 * the address (?ticket=) so a ticket link opens it too.
 */
export function RepoCards(props: {
  readonly page: RepoPage;
  readonly data: ReadonlyMap<string, ChatData>;
  readonly nowMs: number;
  /** The repo's part of the one list; null with it off. */
  readonly list: ListRepo | null;
}) {
  const { page, data, list } = props;
  const now = new Date(props.nowMs);
  const oneStatus = useReleaseFlag(ONE_AGENT_STATUS_FLAG);
  const [ticketId, setTicket] = useRepoTicket();
  const [agentKey, setAgentKey] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const agents = page.roster.map((agent) => agentCard(page, agent, data, now, list, oneStatus));
  const open = page.tickets.filter((ticket) => ticket.state !== "closed");
  const tickets = open.map((ticket) => ticketCard(page, ticket, data, now, list, oneStatus));
  const closed = page.tickets.length - open.length;
  const addressed =
    ticketId && ticketId !== ALL_TICKETS
      ? page.tickets.find((ticket) => ticket.id === ticketId)
      : undefined;
  const preview =
    agents.find((card) => card.key === agentKey) ??
    (addressed ? ticketCard(page, addressed, data, now, list, oneStatus) : null);
  const openCard = (card: Card) => {
    if (card.ticket) setTicket(card.ticket.id);
    else setAgentKey(card.key);
  };
  const ticketCards = (list: ReadonlyArray<Card>, onOpen?: () => void) =>
    list.map((card) => (
      <li key={card.key}>
        <RepoCard
          card={card}
          now={now}
          onPreview={() => {
            onOpen?.();
            openCard(card);
          }}
        />
      </li>
    ));
  return (
    <>
      <section aria-label="Agents">
        <h2 className="mb-1.5 text-sm font-semibold">Agents</h2>
        <ul className="grid gap-3 md:grid-cols-3">
          {agents.map((card) => (
            <li key={card.key}>
              <RepoCard card={card} now={now} onPreview={() => openCard(card)} />
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Tickets">
        <h2 className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
          Tickets · {open.length} open
          <span className="ms-auto flex items-center gap-3 text-xs font-normal text-muted-foreground">
            {open.length > TICKETS_SHOWN ? (
              <button
                type="button"
                className="cursor-pointer font-medium text-foreground hover:underline"
                onClick={() => setAll(true)}
              >
                See all {open.length} ›
              </button>
            ) : null}
            <button
              type="button"
              className="cursor-pointer hover:underline"
              onClick={() => setTicket(ALL_TICKETS)}
            >
              {closed > 0 ? `${closed} closed recently · ` : ""}History ›
            </button>
          </span>
        </h2>
        {tickets.length === 0 ? (
          <p className="rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">
            No open tickets.
          </p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-3">
            {ticketCards(tickets.slice(0, TICKETS_SHOWN))}
          </ul>
        )}
      </section>
      <Dialog open={all} onOpenChange={setAll}>
        <DialogPopup className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Open tickets · {page.app}</DialogTitle>
            <DialogDescription>{open.length} open. Click one to preview it.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <ul className="flex flex-col gap-2">{ticketCards(tickets, () => setAll(false))}</ul>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
      <CardPreview
        card={preview}
        now={now}
        onClose={() => {
          setAgentKey(null);
          if (addressed) setTicket(null);
        }}
      />
    </>
  );
}

function StatusChip(props: { readonly card: Card }) {
  const { one, status } = props.card;
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 text-2xs leading-5 font-semibold whitespace-nowrap",
        one ? ONE_TONE[one] : STATUS_TONE[status],
      )}
    >
      {one ? AGENT_STATUS_WORD[one] : CARD_STATUS[status]}
    </span>
  );
}

/** A card; the whole card opens its preview, Close (a ticket) and Start chat sit above it. */
function RepoCard(props: {
  readonly card: Card;
  readonly now: Date;
  readonly onPreview: () => void;
}) {
  const { card } = props;
  const router = useRouter();
  const noChat = card.ticket === null && card.chat === null;
  return (
    <article
      className={cn(
        "relative flex h-full min-h-36 flex-col gap-1.5 rounded-xl border bg-card p-3 transition-shadow",
        noChat ? "bg-muted/40" : "hover:shadow-md",
        card.status === "you" && "border-guest/50",
      )}
    >
      {noChat ? null : (
        <button
          type="button"
          aria-label={`Preview ${card.title}`}
          onClick={props.onPreview}
          className="absolute inset-0 cursor-pointer rounded-xl"
        />
      )}
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm font-semibold">{card.title}</span>
        {noChat && !card.one ? null : <StatusChip card={card} />}
      </span>
      {card.waiting ? <WordChips words={card.waiting.words} total={card.waiting.total} /> : null}
      <span className="line-clamp-2 text-xs text-muted-foreground">{card.summary}</span>
      <span className="mt-auto flex items-center gap-2 pt-1 text-2xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {card.lastActive ? `Last active ${timeAgo(card.lastActive, props.now)}` : ""}
        </span>
        {card.ticket ? <CloseTicket ticket={card.ticket} /> : null}
        {noChat ? (
          <Button
            size="xs"
            variant="outline"
            disabled={card.start === null}
            onClick={() => card.start && router.history.push(card.start)}
          >
            <PlusIcon /> Start chat
          </Button>
        ) : (
          <Button size="xs" variant="outline" className="relative" onClick={props.onPreview}>
            Preview
          </Button>
        )}
      </span>
    </article>
  );
}

function CloseTicket(props: { readonly ticket: RepoTicket }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const close = async (outcome: string) => {
    setBusy(true);
    await settle(
      async () => {
        try {
          await closeTicket(props.ticket, outcome);
          await refreshRepoPage(props.ticket.app);
          toastManager.add({ type: "success", title: `Ticket closed: ${outcome}` });
          setOpen(false);
        } catch (error) {
          failToast(error);
        }
      },
      () => {
        setBusy(false);
      },
    );
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            className="relative"
            aria-label={`Close ${props.ticket.title}`}
          />
        }
      >
        <CircleCheckBigIcon /> Close
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-80">
        <TicketClose busy={busy} onClose={(outcome) => void close(outcome)} />
      </PopoverPopup>
    </Popover>
  );
}

/** The chat framed alone: live, with its composer, and no side panel (the items sit beside it). */
const chatOnly = (href: string) => `${href}${href.includes("?") ? "&" : "?"}popup&chatonly`;

/**
 * A card's preview: the actual chat on the left (live, reply in it), its Work Items on the
 * right; Open full screen goes to the chat's page.
 */
function CardPreview(props: {
  readonly card: Card | null;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  const { card } = props;
  return (
    <Dialog open={card !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="flex h-[85dvh] w-full flex-col overflow-hidden sm:max-w-6xl"
      >
        {card ? <PreviewBody card={card} now={props.now} onClose={props.onClose} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

function PreviewBody(props: {
  readonly card: Card;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  const { card } = props;
  const openChat = useOpenChat();
  const href = card.chat ? chatHref(card.chat.threadId, card.chat.environmentId) : undefined;
  return (
    <>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">
          {card.ticket ? `Ticket ${card.title}` : card.title}
        </h2>
        <StatusChip card={card} />
        <span className="ms-auto flex shrink-0 items-center gap-1.5">
          {card.chat ? <PinButton chat={card.chat} /> : null}
          {href && card.chat ? (
            <Button
              size="sm"
              variant="outline"
              render={<a href={href} />}
              onClick={linkClick(() => {
                props.onClose();
                openChat(card.chat!.threadId, card.chat!.environmentId);
              })}
            >
              <Maximize2Icon /> Open full screen
            </Button>
          ) : null}
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
            <XIcon />
          </Button>
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col border-e">
          {href ? (
            // oxlint-disable-next-line react/iframe-missing-sandbox -- this app's own page, same origin
            <iframe
              key={href}
              src={chatOnly(href)}
              title={card.title}
              className="min-h-0 w-full flex-1 border-0 bg-background"
            />
          ) : card.ticket ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <p className="mb-3 text-sm text-muted-foreground">
                {card.ticket.agent
                  ? "This ticket's chat is on a machine that hasn't reported in, so it can't open here."
                  : "No agent was started for this ticket."}
              </p>
              <TicketDetails ticket={repoTicketView(card.ticket)} now={props.now} />
            </div>
          ) : (
            <p className="p-6 text-sm text-muted-foreground">
              This chat's machine hasn't reported in, so it can't open here.
            </p>
          )}
        </div>
        <aside className="flex w-80 shrink-0 flex-col overflow-y-auto bg-muted/30 p-3">
          {card.chat ? (
            <PreviewItems chat={card.chat} working={card.status === "working"} now={props.now} />
          ) : (
            <p className="text-xs text-muted-foreground">No chat, so no Work Items.</p>
          )}
        </aside>
      </div>
    </>
  );
}

/** The chat's Work Items, open ones first; a row opens the item. */
function PreviewItems(props: {
  readonly chat: PreviewChat;
  readonly working: boolean;
  readonly now: Date;
}) {
  const { items, loaded } = useWorkItems(props.chat.threadId);
  const openItem = useOpenItem();
  const live = items.filter((item) => !item.general);
  const open = live.filter((item) => !item.stashed && item.status !== "done").length;
  return (
    <>
      <h3 className="mb-1 text-xs font-semibold text-muted-foreground uppercase">
        Work Items · {open}
      </h3>
      {live.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {loaded ? "No Work Items yet." : "Reading its Work Items…"}
        </p>
      ) : (
        <ItemGroups
          items={live}
          threadId={props.chat.threadId}
          now={props.now}
          activeId={null}
          working={props.working}
          onSelect={(id) => {
            const item = live.find((entry) => entry.id === id);
            if (item) openItem(props.chat, item.number);
          }}
        />
      )}
    </>
  );
}

/** Pin to sidebar: adds the chat to the sidebar's Pinned view (or takes it off). */
function PinButton(props: { readonly chat: PreviewChat }) {
  const { isPinned, pin, unpin } = usePinnedChats();
  const { environmentId, threadId } = props.chat;
  if (environmentId === null)
    return (
      <Button size="sm" variant="outline" disabled title="Its machine hasn't reported in">
        <PinIcon /> Pin to sidebar
      </Button>
    );
  const ref = { environmentId, threadId };
  const pinned = isPinned(ref);
  return (
    <Button
      size="sm"
      variant="outline"
      aria-pressed={pinned}
      onClick={() => void (pinned ? unpin(ref) : pin(ref)).catch(failToast)}
    >
      {pinned ? <PinOffIcon /> : <PinIcon />} {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
    </Button>
  );
}
