import { useRouter } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckBigIcon,
  ListChecksIcon,
  MessageSquareIcon,
  MicIcon,
  PlusIcon,
  SendIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { useOpenReposPanel } from "../phoneHome/PhoneHome";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import { SheetFrame } from "../phoneNow/NeedSheet";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { failToast, PhoneTopBar, useOpenChat } from "../phoneNow/phoneParts";
import { OtherChatsList } from "../chatRole/ChatRoleSelect";
import { ticketType } from "../rowTypes/rowTypes";
import { TypeChip } from "../rowTypes/TypeChip";
import { type MessageTarget, MessageAgentSheet } from "./MessageAgentSheet";
import { ALL_TICKETS, RepoTicketPanel, useRepoTicket } from "./RepoTicketPanel";
import { SteerSheet, type SteerTarget } from "./SteerSheet";
import { CHIP_ROLES, type NowChip, nowChip } from "../desktopHome/desktopRepoData";
import {
  type Agent,
  agentChat,
  agentLine,
  agentLook,
  repoAgentStatus,
  agentWhere,
  type BacklogItem,
  type BacklogLane,
  LANES,
  moveBacklogItem,
  orderLane,
  refreshRepoPage,
  type RepoPage,
  startAgentLink,
  useRepoPage,
  type AgentRole,
  assignBacklogItem,
} from "./phoneReposData";
import { Folded } from "../formParts";
import { useRepoItemsLinks } from "../repoItems/useRepoItemsLinks";
import { RepoReviewLine } from "../reviewQueue/ReviewQueue";
import { useScreenNow } from "../useScreenNow";
import {
  AGENT_STATUS_DOT,
  AGENT_STATUS_WORD,
  agentAsks,
  agentStatusLine,
  ONE_AGENT_STATUS_FLAG,
} from "../agentStatus";
import { useOneList } from "../needs/OneList";
import { useReleaseFlag } from "../releaseFlags";

const LOOK_DOT = {
  waiting: "bg-warning",
  working: "bg-info",
  idle: "bg-muted-foreground/50",
  none: "bg-border",
} as const;

const AGENT_SHORT: Record<string, string> = {
  frontend: "Front-end",
  developer: "Developer",
  maintenance: "Maintenance",
};

/** A 🎙 Steer button for a repo card or a page's top bar. */
export function SteerButton(props: { readonly onClick: () => void; readonly compact?: boolean }) {
  return (
    <Button
      size={props.compact ? "icon-xl" : "lg"}
      variant="outline"
      className={props.compact ? "shrink-0" : "h-11 shrink-0"}
      aria-label="Steer"
      onClick={props.onClick}
    >
      <MicIcon />
      {props.compact ? null : "Steer"}
    </Button>
  );
}

function Section(props: {
  readonly title: string;
  readonly count?: number;
  readonly end?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex min-h-6 items-center gap-2 text-sm font-semibold text-muted-foreground uppercase">
        {props.title}
        {props.count !== undefined ? (
          <span className="rounded-full bg-muted px-2 text-xs leading-5">{props.count}</span>
        ) : null}
        {props.end ? <span className="ms-auto normal-case">{props.end}</span> : null}
      </h2>
      {props.children}
    </section>
  );
}

function AgentCard(props: {
  readonly page: RepoPage;
  readonly agent: Agent;
  readonly onMessage: (target: MessageTarget) => void;
}) {
  const { agent, page } = props;
  const chat = agentChat(agent);
  const openChat = useOpenChat();
  const router = useRouter();
  // The repo's Work Items page, on this agent's chat.
  const itemsPage = useRepoItemsLinks();
  const look = agentLook(agent);
  const where = agentWhere(agent);
  const start = startAgentLink(page, agent);
  const list = useOneList();
  const now = useScreenNow().getTime();
  const one = useReleaseFlag(ONE_AGENT_STATUS_FLAG)
    ? repoAgentStatus(agent, now, agentAsks(list, page.app, agent.role))
    : null;
  const onYou = one ? one === "you" : look === "waiting";
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-3",
        onYou && "border-warning/60",
      )}
    >
      <div className="flex items-center gap-2">
        <span
          aria-label={one ? AGENT_STATUS_WORD[one] : undefined}
          aria-hidden={one ? undefined : true}
          className={cn(
            "size-2 shrink-0 rounded-full",
            one ? AGENT_STATUS_DOT[one] : LOOK_DOT[look],
          )}
        />
        <span className="font-semibold">{agent.name}</span>
        {agent.chats.length > 1 ? (
          <span className="text-xs text-muted-foreground">{agent.chats.length} chats</span>
        ) : null}
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {where
          ? `Chat: ${where}`
          : `${one ? "Stopped" : "No live chat"}: messages wait until you start one`}
      </p>
      <p className="line-clamp-3 text-sm">
        {onYou && (chat?.ask ?? chat?.waitingFor) ? (
          <span className="font-medium text-warning-foreground">
            {chat?.ask ?? chat?.waitingFor}
          </span>
        ) : one ? (
          agentStatusLine(one, chat?.on)
        ) : (
          agentLine(agent)
        )}
      </p>
      <div className="grid grid-cols-3 gap-1.5">
        <Button
          size="lg"
          className="h-11"
          onClick={() =>
            props.onMessage({ app: page.app, name: agent.name, threadId: chat?.threadId ?? null })
          }
        >
          <SendIcon /> Message
        </Button>
        {chat ? (
          <>
            <Button
              size="lg"
              variant="outline"
              className="h-11"
              onClick={() => openChat(chat.threadId, chat.environmentId ?? null)}
            >
              <MessageSquareIcon /> Chat
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-11"
              onClick={() => itemsPage.open(props.page.app, `chat:${chat.threadId}`)}
            >
              <ListChecksIcon /> Items
            </Button>
          </>
        ) : (
          <Button
            size="lg"
            variant="outline"
            className="col-span-2 h-11"
            disabled={start === null}
            onClick={() => start && router.history.push(start)}
          >
            <PlusIcon /> Start chat
          </Button>
        )}
      </div>
    </div>
  );
}

const LANE_PREVIEW = 5;

/** Where an item can go from the phone; Done is the agent's (or a ticket's close). */
const MOVE_LANES = LANES.filter((lane) => lane.id !== "done");

function BacklogRow(props: {
  readonly item: BacklogItem;
  /** #15: on a Now row, who has it. */
  readonly chip: NowChip | null;
  readonly onTap: () => void;
}) {
  const label = props.chip
    ? props.chip.noLiveChat
      ? `${props.chip.label} · no live chat`
      : props.chip.label
    : props.item.agent
      ? (AGENT_SHORT[props.item.agent] ?? props.item.agent)
      : null;
  return (
    <button
      type="button"
      onClick={props.onTap}
      className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 py-2 text-left text-sm active:bg-muted"
    >
      <span className="min-w-0 flex-1">
        {props.item.title}
        {props.item.count > 1 ? (
          <span className="ms-1 text-xs text-muted-foreground">×{props.item.count}</span>
        ) : null}
      </span>
      {label ? (
        <span
          className={cn(
            "shrink-0 rounded-full px-1.5 text-2xs leading-5",
            props.chip?.noLiveChat
              ? "bg-warning/15 text-warning-foreground"
              : props.chip?.role === null
                ? "border border-dashed text-muted-foreground"
                : "bg-info/15 text-info-foreground",
          )}
        >
          {label}
        </span>
      ) : null}
      <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

const TICKET_STATE: Record<string, string> = {
  open: "Open",
  working: "Agent on it",
  you: "Your move",
  them: "Waiting on them",
};

/**
 * Fleet fork (#8): one repo's page on the phone. Its agents first (Message, Chat, Items, or Start
 * chat), the next step, Now and Next with tap-to-move and Undo, open tickets with one-tap Close,
 * and the rest (About, Objectives, Later, Parked, Done) folded under More, read-only.
 */
export function PhoneRepoPage(props: { readonly app: string }) {
  const page = useRepoPage(props.app);
  const now = useScreenNow();
  const nowMs = now.getTime();
  const [message, setMessage] = useState<MessageTarget | null>(null);
  const [steer, setSteer] = useState<SteerTarget | null>(null);
  const [moving, setMoving] = useState<BacklogItem | null>(null);
  // #17: the ticket open in the bottom sheet, kept in the address.
  const [ticket, setTicket] = useRepoTicket();
  const [filing, setFiling] = useState(false);
  const [unfolded, setUnfolded] = useState<ReadonlySet<BacklogLane>>(new Set());
  // ‹ opens the Repos drawer (the phone's repo list) instead of landing on Home; with the phone
  // fixes on, the Repos page, one level up.
  const openRepos = useOpenReposPanel();
  const reposPage = usePhoneFixes();
  const itemsPage = useRepoItemsLinks();
  const back = reposPage ? (
    <Button
      size="sm-touch"
      variant="ghost"
      className="-ms-2 shrink-0 touch-manipulation"
      onClick={openRepos}
    >
      <ChevronLeftIcon /> Repos
    </Button>
  ) : (
    <Button size="icon-lg" variant="ghost" aria-label="Repos" onClick={openRepos}>
      <ChevronLeftIcon />
    </Button>
  );

  const move = async (item: BacklogItem, lane: BacklogLane) => {
    setMoving(null);
    if (!page || lane === item.lane) return;
    // Undo puts it back where it was: its old lane, in its old place.
    const before = page.backlog[item.lane].map((entry) => entry.id);
    try {
      await moveBacklogItem(page.app, item.id, { lane, position: "top" });
      toastManager.add({
        type: "success",
        title: `Moved to ${LANES.find((entry) => entry.id === lane)?.label}`,
        description: item.title,
        actionProps: {
          children: "Undo",
          onClick: () =>
            void moveBacklogItem(page.app, item.id, {
              lane: item.lane,
              agent: (item.agent as AgentRole | null) ?? null,
              queuedFor: item.queuedFor?.threadId ?? null,
            })
              .then(() => orderLane(page.app, item.lane, before))
              .catch(failToast),
        },
      });
    } catch (error) {
      failToast(error);
    }
  };

  /** #15: who has a Now item; the hub queues it on that agent's live chat. */
  const assign = async (item: BacklogItem, role: AgentRole | null) => {
    setMoving(null);
    if (!page) return;
    try {
      await assignBacklogItem(page.app, item.id, role);
      toastManager.add({
        type: "success",
        title: role ? `Given to ${AGENT_SHORT[role]}` : "Nobody has it",
        description: item.title,
        actionProps: {
          children: "Undo",
          onClick: () =>
            void moveBacklogItem(page.app, item.id, {
              lane: item.lane,
              agent: (item.agent as AgentRole | null) ?? null,
              queuedFor: item.queuedFor?.threadId ?? null,
            }).catch(failToast),
        },
      });
    } catch (error) {
      failToast(error);
    }
  };

  if (!page)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PhoneTopBar title={props.app} start={back} bordered />
        <p className="p-4 text-sm text-muted-foreground">Loading {props.app}…</p>
      </div>
    );
  const tickets = page.tickets.filter((ticket) => ticket.state !== "closed");
  const lane = (id: BacklogLane, empty: string) => {
    const all = page.backlog[id];
    // A long lane shows its top few until asked, so the page stays a short scroll.
    const shown = unfolded.has(id) ? all : all.slice(0, LANE_PREVIEW);
    return (
      <Section title={LANES.find((entry) => entry.id === id)!.label} count={all.length}>
        {all.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {shown.map((item) => (
              <li key={item.id}>
                <BacklogRow
                  item={item}
                  chip={id === "now" ? nowChip(page.roster, item, nowMs) : null}
                  onTap={() => setMoving(item)}
                />
              </li>
            ))}
          </ul>
        )}
        {shown.length < all.length ? (
          <Button
            size="lg"
            variant="ghost"
            className="h-11"
            onClick={() => setUnfolded((open) => new Set([...open, id]))}
          >
            Show all {all.length}
          </Button>
        ) : null}
      </Section>
    );
  };
  const readOnlyList = (items: ReadonlyArray<BacklogItem>) =>
    items.length === 0 ? (
      <span className="text-muted-foreground">Nothing here.</span>
    ) : (
      items.map((item) => (
        <span key={item.id} className="border-t py-1.5 first:border-t-0">
          {item.title}
        </span>
      ))
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PhoneTopBar
        title={page.app}
        start={back}
        end={
          <SteerButton
            compact={reposPage}
            onClick={() => setSteer({ app: page.app, chat: null })}
          />
        }
        bordered
      />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-3 pb-24">
        <RepoReviewLine app={page.app} phone />
        <Section title="Agents">
          <div className="flex flex-col gap-2">
            {page.roster.map((agent) => (
              <AgentCard key={agent.role} page={page} agent={agent} onMessage={setMessage} />
            ))}
          </div>
        </Section>
        {reposPage ? (
          <button
            type="button"
            onClick={() => itemsPage.open(page.app)}
            className="flex min-h-11 w-full cursor-pointer touch-manipulation items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-left active:bg-muted"
          >
            <ListChecksIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 font-semibold">Work Items</span>
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ) : null}
        <Section title="Other chats on this repo" count={page.otherChats?.length ?? 0}>
          <OtherChatsList page={page} phone />
        </Section>
        {page.nextStep ? (
          <Section title="Next step">
            <p className="rounded-xl border bg-card p-3 text-sm">{page.nextStep}</p>
          </Section>
        ) : null}
        {lane("now", "Nothing in Now. Tap an item in Next to move it up.")}
        {lane("next", "Nothing in Next.")}
        <Section
          title="Tickets"
          count={tickets.length}
          end={
            <Button size="sm" variant="outline" onClick={() => setFiling(true)}>
              <PlusIcon /> New ticket
            </Button>
          }
        >
          {tickets.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open tickets.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {tickets.map((ticket) => (
                <li
                  key={ticket.id}
                  className="flex items-center gap-2 rounded-lg border bg-card py-1.5 ps-3 pe-1.5"
                >
                  <button
                    type="button"
                    aria-label={`Open ticket: ${ticket.title}`}
                    onClick={() => setTicket(ticket.id)}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col text-left"
                  >
                    <span className="flex items-center gap-1.5">
                      <TypeChip type={ticketType(ticket.type)} />
                      <span className="min-w-0 text-sm">{ticket.title}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {ticket.who ? `For ${ticket.who} · ` : ""}
                      {ticket.waitingFor ?? TICKET_STATE[ticket.state] ?? ticket.state}
                    </span>
                  </button>
                  <Button
                    size="lg"
                    variant="outline"
                    className="h-11 shrink-0"
                    onClick={() => setTicket(ticket.id)}
                  >
                    <CircleCheckBigIcon /> Close
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button
            variant="ghost-muted"
            className="mt-1 self-start"
            onClick={() => setTicket(ALL_TICKETS)}
          >
            All tickets ›
          </Button>
        </Section>
        <Section title="More">
          <div className="flex flex-col gap-2">
            <Folded touch title="About">
              {page.vision ? <p>{page.vision}</p> : null}
              {page.goals ? <p className="text-muted-foreground">{page.goals}</p> : null}
              {!page.vision && !page.goals ? (
                <span className="text-muted-foreground">No About yet.</span>
              ) : null}
            </Folded>
            <Folded touch title="Objectives">
              {(["now", "next", "later"] as const).map((when) => (
                <div key={when} className="flex flex-col">
                  <span className="text-xs font-semibold text-muted-foreground uppercase">
                    {when}
                  </span>
                  {page.objectives[when].length === 0 ? (
                    <span className="text-muted-foreground">None.</span>
                  ) : (
                    page.objectives[when].map((objective) => (
                      <span key={objective}>{objective}</span>
                    ))
                  )}
                </div>
              ))}
            </Folded>
            <Folded touch title={`Later · ${page.backlog.later.length}`}>
              {readOnlyList(page.backlog.later)}
            </Folded>
            <Folded touch title={`Parked · ${page.backlog.parked.length}`}>
              {readOnlyList(page.backlog.parked)}
            </Folded>
            <Folded touch title={`Done · ${page.backlog.done.length}`}>
              {readOnlyList(page.backlog.done)}
            </Folded>
          </div>
        </Section>
      </div>

      <MessageAgentSheet target={message} onClose={() => setMessage(null)} />
      <SteerSheet target={steer} onClose={() => setSteer(null)} />
      <PhoneSheet open={moving !== null} onClose={() => setMoving(null)}>
        {moving ? (
          <>
            <SheetTitle>{moving.title}</SheetTitle>
            <p className="text-xs text-muted-foreground">Move it to</p>
            <div className="grid grid-cols-2 gap-2">
              {MOVE_LANES.map((entry) => (
                <Button
                  key={entry.id}
                  size="xl"
                  variant={entry.id === moving.lane ? "secondary" : "outline"}
                  disabled={entry.id === moving.lane}
                  onClick={() => void move(moving, entry.id)}
                >
                  {entry.label}
                </Button>
              ))}
            </div>
            {moving.lane === "now" ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Who has it (queued on their live chat for its downtime)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {[...CHIP_ROLES, { role: null, label: "Nobody" }].map((entry) => (
                    <Button
                      key={entry.label}
                      size="xl"
                      variant={
                        entry.role === nowChip(page.roster, moving, nowMs).role
                          ? "secondary"
                          : "outline"
                      }
                      disabled={entry.role === nowChip(page.roster, moving, nowMs).role}
                      onClick={() => void assign(moving, entry.role)}
                    >
                      {entry.label}
                    </Button>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </PhoneSheet>
      <RepoTicketPanel
        page={page}
        app={props.app}
        ticket={ticket}
        onTicket={setTicket}
        side="bottom"
      />
      {filing ? (
        <PhoneNewTicket
          app={props.app}
          onClose={() => {
            setFiling(false);
            void refreshRepoPage(props.app);
          }}
        />
      ) : null}
    </div>
  );
}

/** A bottom sheet in the phone Now look, focused on itself so the keyboard stays down. */
function PhoneSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup
        side="bottom"
        showCloseButton={false}
        className="max-h-[88dvh]"
        initialFocus={body}
      >
        <SheetFrame ref={body}>{props.children}</SheetFrame>
      </SheetPopup>
    </Sheet>
  );
}
