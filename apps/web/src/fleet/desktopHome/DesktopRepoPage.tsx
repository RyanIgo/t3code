import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckBigIcon,
  ClockIcon,
  EllipsisIcon,
  EyeIcon,
  GripVerticalIcon,
  ListChecksIcon,
  MenuIcon,
  MessageSquareIcon,
  MicIcon,
  PencilIcon,
  PlusIcon,
  TicketPlusIcon,
  XIcon,
} from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";

import { OtherChatsList, SupportChatsList } from "../chatRole/ChatRoleSelect";
import { useItemsHome } from "../home/itemsHomeData";
import { TicketClose } from "../phoneNow/NeedSheet";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { closeTicket } from "../phoneNow/phoneNowData";
import { failToast, useOpenChat } from "../phoneNow/phoneParts";
import { ticketType } from "../rowTypes/rowTypes";
import { TypeChip } from "../rowTypes/TypeChip";
import { chatWhere } from "../phoneRepos/chatPresence";
import {
  addBacklog,
  type Agent,
  type AgentChat,
  type AgentRole,
  assignBacklogItem,
  agentChat,
  agentLine,
  agentLook,
  agentWhere,
  type BacklogItem,
  type BacklogLane,
  LANES,
  moveBacklogItem,
  orderLane,
  queueBacklogItem,
  type RepoPage,
  type RepoTicket,
  refreshRepoPage,
  setNextStep,
  startAgentLink,
  ticketInSource,
  useRepoPage,
} from "../phoneRepos/phoneReposData";
import { ALL_TICKETS, RepoTicketPanel, useRepoTicket } from "../phoneRepos/RepoTicketPanel";
import { TICKET_STATE } from "../quickTicket/quickTicket";
import { AgentDot, StatusPill } from "../workItems/ItemStatusPicker";
import { timeAgo } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import {
  agentQueue,
  CHIP_ROLES,
  droppedOrder,
  nowChip,
  queuedAgentName,
  type NowChip,
  type RepoItemRow,
  MOVABLE_LANES,
  nudged,
  repoWorkItems,
} from "./desktopRepoData";
import { LOOK_DOT, RepoBadge, useItemHref, useOpenItem } from "./desktopParts";
import { SteerPanel } from "./SteerPanel";
import { RepoSwitcher } from "../repoSwitch/RepoSwitcher";
import { Tip } from "../TipButton";
import { chatHref, linkClick } from "../fleetLinks";
import { HOME_CRUMB, PlaceCrumbs } from "../chatPage/PlaceCrumbs";
import { useRepoLinks } from "../useRepoLinks";
import { RepoReviewLine } from "../reviewQueue/ReviewQueue";
import { ChatPopup, type PopupChat } from "../chatPopup/ChatPopup";
import { settle } from "../settle";
import { useReleaseFlag } from "../releaseFlags";
import { RepoGlance } from "./RepoGlance";
import { Folded } from "../formParts";

/** The agents-first repo page (RepoGlance), dark on live until its release batch. */
const REPO_GLANCE_FLAG = "747280cdf1b7";

const laneLabel = (lane: BacklogLane) => LANES.find((entry) => entry.id === lane)?.label ?? lane;

const KIND_TONE: Record<string, string> = {
  error: "bg-destructive/12 text-destructive",
  idea: "bg-success/12 text-success-foreground",
  update: "bg-info/12 text-info-foreground",
  feedback: "bg-guest/15 text-guest-foreground",
};
const KINDS = ["error", "update", "feedback", "idea"] as const;

/**
 * Fleet fork (#11 pass 2): a repo's page on a computer, built like the phone's. Agents first, the
 * next step, then Now / Next, open Work Items and tickets side by side; the rest under More. The
 * hub's own repo page stays in ☰.
 */
export function DesktopRepoPage(props: {
  readonly app: string;
  /** #60: another repo picked in the title; without it the repo's own address opens. */
  readonly onOpenRepo?: (app: string) => void;
}) {
  const page = useRepoPage(props.app);
  const links = useRepoLinks();
  // #17: the ticket open in the right-hand panel, kept in the address.
  const [ticket, setTicket] = useRepoTicket();
  const [steer, setSteer] = useState<{ app: string | null; text: string } | null>(null);
  // #15: the backlog item being dragged, so the agents and lanes light up as drop targets.
  const [dragging, setDragging] = useState<BacklogItem | null>(null);
  // #15: a row dropped into another lane is re-mounted there, so its own dragend never comes;
  // any drop or drag end on the page ends the drag (capture: targets stop the drop's bubbling).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window drop/dragend listeners while a row is dragged
  useEffect(() => {
    if (!dragging) return;
    // After the target's own drop handler has run, so the drop bar is still there for it.
    const end = () => window.setTimeout(() => setDragging(null), 0);
    window.addEventListener("drop", end, true);
    window.addEventListener("dragend", end, true);
    return () => {
      window.removeEventListener("drop", end, true);
      window.removeEventListener("dragend", end, true);
    };
  }, [dragging]);
  const openRepo = props.onOpenRepo ?? ((app: string) => links.open(app));
  // The agents-first page; Backlog and Work Items open from the header, unchanged.
  const glance = useReleaseFlag(REPO_GLANCE_FLAG);
  const [view, setView] = useState<"backlog" | "items" | null>(null);
  // The page shows where it belongs, read like the chat page: Home › repo › ticket.
  const openTicket =
    ticket && ticket !== ALL_TICKETS
      ? (page?.tickets.find((entry) => entry.id === ticket) ?? null)
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/30">
      {/* #15: the repo has the whole window; its crumbs lead back Home. */}
      <WorkspacePageHeader electron={isElectron} className="border-b bg-background">
        <RepoBadge app={props.app} large />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="flex min-w-0 text-base leading-tight font-semibold">
            <PlaceCrumbs
              large
              tag={page?.machine ?? null}
              crumbs={[
                HOME_CRUMB,
                {
                  label: props.app,
                  href: links.href(props.app),
                  node: <RepoSwitcher app={props.app} onPick={openRepo} className="-mx-1 px-1" />,
                },
                ...(ticket && ticket !== ALL_TICKETS
                  ? [
                      {
                        label: `Ticket ${ticket}`,
                        href: links.href(props.app, ticket),
                        fit: "keep" as const,
                        ...(openTicket ? { title: openTicket.title } : {}),
                      },
                    ]
                  : []),
              ]}
            />
          </h1>
          {page ? (
            <span className="truncate text-xs text-muted-foreground">
              {[page.machine, page.repo].filter(Boolean).join(" · ") || "Where it lives: not set"}
            </span>
          ) : null}
        </div>
        {glance && page ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setView("backlog")}>
              <MenuIcon /> Backlog ·{" "}
              {page.backlog.now.length + page.backlog.next.length + page.backlog.later.length}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setView("items")}>
              <ListChecksIcon /> Work Items
            </Button>
          </>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => setSteer({ app: props.app, text: "" })}>
          <MicIcon /> Steer {props.app}
        </Button>
        <RepoMenu />
      </WorkspacePageHeader>
      {page ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-gutter-both">
          <div className="mx-auto flex max-w-[90rem] flex-col gap-4">
            <RepoReviewLine app={page.app} />
            {glance ? (
              <RepoGlance
                page={page}
                nextStep={<NextStep page={page} />}
                tickets={<TicketsColumn page={page} />}
                more={<More page={page} />}
              />
            ) : (
              <>
                <NextStep page={page} />
                {/* #35: open tickets above the agents, one row high; See all opens the full list. */}
                <TicketsColumn page={page} />
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  {page.roster.map((agent) => (
                    <AgentCard key={agent.role} page={page} agent={agent} dragging={dragging} />
                  ))}
                  {/* #35: other chats as a fourth card, right of Maintenance; #32: Support on top. */}
                  <section className="flex min-h-0 flex-col gap-3">
                    <div className="flex flex-col">
                      <ColumnTitle title="Support" count={page.support?.length ?? 0} />
                      <div className="max-h-48 min-h-0 overflow-y-auto">
                        <SupportChatsList page={page} />
                      </div>
                    </div>
                    <div className="flex flex-col">
                      <ColumnTitle title="Other chats" count={page.otherChats?.length ?? 0} />
                      <div className="max-h-72 min-h-0 overflow-y-auto">
                        <OtherChatsList page={page} />
                      </div>
                    </div>
                  </section>
                </div>
                <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
                  <BacklogColumn page={page} dragging={dragging} onDragging={setDragging} />
                  <WorkItemsColumn app={page.app} />
                </div>
                <More page={page} />
              </>
            )}
          </div>
          {glance ? (
            <Dialog open={view !== null} onOpenChange={(open) => !open && setView(null)}>
              <DialogPopup bottomStickOnMobile={false} className="sm:max-w-5xl">
                <DialogHeader>
                  <DialogTitle>
                    {view === "backlog" ? "Backlog" : "Work Items"} · {page.app}
                  </DialogTitle>
                </DialogHeader>
                <DialogPanel>
                  {view === "backlog" ? (
                    <BacklogColumn page={page} dragging={dragging} onDragging={setDragging} />
                  ) : view === "items" ? (
                    <WorkItemsColumn app={page.app} />
                  ) : null}
                </DialogPanel>
              </DialogPopup>
            </Dialog>
          ) : null}
        </div>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">Loading {props.app}…</p>
      )}
      <RepoTicketPanel
        page={page}
        app={props.app}
        ticket={ticket}
        onTicket={setTicket}
        side="right"
      />
      <SteerPanel target={steer} apps={[props.app]} onClose={() => setSteer(null)} />
    </div>
  );
}

/** ☰ on the repo page: the home (the repo switcher lists the repos). */
function RepoMenu() {
  const navigate = useNavigate();
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label="Menu"
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          />
        }
      >
        <MenuIcon className="size-5" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => void navigate({ to: "/hub/$page", params: { page: "overview" } })}>
          Home
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function ColumnTitle(props: {
  readonly title: string;
  readonly count?: number;
  readonly end?: ReactNode;
}) {
  return (
    <h2 className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
      {props.title}
      {props.count === undefined ? null : (
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">
          {props.count}
        </span>
      )}
      {props.end ? (
        <span className="ms-auto text-xs font-normal text-muted-foreground">{props.end}</span>
      ) : null}
    </h2>
  );
}

/** The repo's one-line next step, edited in place. */
function NextStep(props: { readonly page: RepoPage }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    void setNextStep(props.page.app, text.trim())
      .then(() => setEditing(false))
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex items-center gap-3 rounded-xl border border-info/30 bg-info/8 px-3 py-2 text-sm">
      <span className="shrink-0 text-2xs font-bold tracking-wide text-info-foreground uppercase">
        Next step
      </span>
      {editing ? (
        <form
          className="flex min-w-0 flex-1 items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label="Next step"
            className="h-8 flex-1"
            autoFocus
          />
          <Button type="submit" size="sm" disabled={busy}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <span className={cn("min-w-0 flex-1", !props.page.nextStep && "text-muted-foreground")}>
            {props.page.nextStep ?? "No next step yet."}
          </span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setText(props.page.nextStep ?? "");
              setEditing(true);
            }}
          >
            <PencilIcon /> Edit
          </Button>
        </>
      )}
    </div>
  );
}

/** One agent: what it's on, its live chats, and Chat / Items, or Start chat when it has none. */
function AgentCard(props: {
  readonly page: RepoPage;
  readonly agent: Agent;
  readonly dragging: BacklogItem | null;
}) {
  const { agent, page } = props;
  const nowMs = Date.parse(useNowMinute());
  const chat = agentChat(agent, nowMs);
  const look = agentLook(agent, nowMs);
  const where = agentWhere(agent, nowMs);
  const openItem = useOpenItem();
  const itemLink = useItemHref();
  const router = useRouter();
  const start = startAgentLink(page, agent);
  const [popup, setPopup] = useState<PopupChat | null>(null);
  // The agent's chats open in place, as from the role list; the pop-up is a Quick look.
  const openChat = useOpenChat();
  const openAgentChat = (entry: AgentChat) => openChat(entry.threadId, entry.environmentId ?? null);
  // #35: every chat of this agent that's open on a machine, not just the best one.
  const live = agent.chats.filter((entry) => entry.archived !== true && entry.state !== "none");
  const asks = look === "waiting" ? (chat?.ask ?? chat?.waitingFor ?? null) : null;
  const queued = agentQueue(agent);
  // #15: drop a backlog item here to queue it on this agent's live chat for its downtime.
  const canTake =
    props.dragging !== null &&
    chat !== null &&
    props.dragging.queuedFor?.threadId !== chat.threadId;
  const drop = useDropTarget(canTake, page, (item) => {
    if (chat) void queueItem(page, item, chat.threadId, agent.name);
  });
  return (
    <div
      {...drop.props}
      aria-dropeffect={canTake ? "move" : undefined}
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border bg-card p-3 transition-shadow",
        look === "waiting" && "border-warning/60",
        canTake && "border-dashed border-primary/60",
        drop.over && "ring-2 ring-primary",
        props.dragging !== null && chat === null && "opacity-60",
      )}
    >
      <div className="flex items-center gap-2">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", LOOK_DOT[look])} />
        <span className="min-w-0 flex-1 truncate font-semibold">{agent.name}</span>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 text-2xs leading-5 font-semibold",
            look === "waiting"
              ? "bg-warning/15 text-warning-foreground"
              : look === "working"
                ? "bg-info/12 text-info-foreground"
                : "bg-muted text-muted-foreground",
          )}
        >
          {look === "waiting"
            ? "Waiting on you"
            : look === "working"
              ? "Working"
              : chat
                ? "Idle"
                : "No live chat"}
        </span>
      </div>
      <p className="line-clamp-2 text-sm text-muted-foreground">
        {asks ? (
          <span className="font-medium text-warning-foreground">Asks: {asks}</span>
        ) : (
          agentLine(agent, nowMs)
        )}
      </p>
      <p className="truncate text-2xs text-muted-foreground">
        {where ? `Chat: ${where}` : "Messages go to the backlog until you start a chat"}
      </p>
      {canTake ? (
        <p className="rounded-md bg-primary/8 px-2 py-1 text-xs font-medium text-primary">
          Drop to queue for {agent.name}: handed over when its chat is idle
        </p>
      ) : props.dragging !== null && chat === null ? (
        <p className="text-xs text-muted-foreground">No live chat to queue on: start one first</p>
      ) : null}
      {queued.length > 0 ? (
        <div className="rounded-md border border-dashed px-2 py-1">
          <p className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
            <ClockIcon className="size-3" /> Queued: {queued.length}
          </p>
          <ul className="flex flex-col">
            {queued.map((entry) => (
              <li key={entry.id} className="flex items-center gap-1 text-xs">
                <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                <Tip tip="Pull back: take it off the queue">
                  <button
                    type="button"
                    aria-label={`Pull back ${entry.title}`}
                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted"
                    onClick={() => void pullBack(page, entry.id, entry.title, entry.threadId)}
                  >
                    <XIcon className="size-3" />
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {/* #35: the agent's live chats; each opens in a pop-up over this page. */}
      {live.length > 0 ? (
        <ul className="flex flex-col border-t pt-1">
          {live.map((entry) => (
            <li key={entry.threadId}>
              <a
                href={chatHref(entry.threadId, entry.environmentId ?? null)}
                onClick={linkClick(() => openAgentChat(entry))}
                className="flex min-h-7 cursor-pointer items-center gap-2 rounded px-1 text-xs hover:bg-muted"
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    entry.state === "waiting"
                      ? "bg-warning"
                      : entry.state === "working"
                        ? "bg-info"
                        : "bg-success",
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{chatTitle(entry)}</span>
                <span className="shrink-0 text-2xs text-muted-foreground">
                  {entry.machine ?? ""}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
        {chat ? (
          <>
            <Button
              size="sm"
              render={<a href={chatHref(chat.threadId, chat.environmentId ?? null)} />}
              onClick={linkClick(() => openAgentChat(chat))}
            >
              <MessageSquareIcon /> Chat
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPopup(popupOf(chat))}>
              <EyeIcon /> Quick look
            </Button>
            <Button
              size="sm"
              variant="outline"
              render={<a href={itemLink(chat.threadId, chat.environmentId ?? null)} />}
              onClick={linkClick(() =>
                openItem({ threadId: chat.threadId, environmentId: chat.environmentId ?? null }),
              )}
            >
              <ListChecksIcon /> Items
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={start === null}
            onClick={() => start && router.history.push(start)}
          >
            <PlusIcon /> Start chat
          </Button>
        )}
      </div>
      <ChatPopup chat={popup} onClose={() => setPopup(null)} />
    </div>
  );
}

const chatTitle = (chat: AgentChat) => chat.title || chat.on || chat.threadId.slice(0, 8);
const popupOf = (chat: AgentChat): PopupChat => ({
  threadId: chat.threadId,
  environmentId: chat.environmentId ?? null,
  title: chatTitle(chat),
});

const LANE_PREVIEW = 6;

/** #15: what a dragged backlog row carries (its id); anything else dropped is ignored. */
const DRAG_TYPE = "application/x-fleet-backlog";

const undoable = (title: string, description: string, undo: () => Promise<unknown>) =>
  toastManager.add({
    type: "success",
    title,
    description,
    actionProps: { children: "Undo", onClick: () => void undo().catch(failToast) },
  });

/**
 * #15: queues an item on an agent chat, with Undo. Queueing a parked item brings it to Next, so
 * its Undo parks it again (which also clears the queue).
 */
async function queueItem(page: RepoPage, item: BacklogItem, threadId: string, name: string) {
  const before = item.queuedFor?.threadId ?? null;
  try {
    await queueBacklogItem(page.app, item.id, threadId);
    undoable(`Queued for ${name}`, `${item.title}: handed over when its chat is idle`, () =>
      item.lane === "parked"
        ? moveBacklogItem(page.app, item.id, { lane: "parked" })
        : queueBacklogItem(page.app, item.id, before),
    );
  } catch (error) {
    failToast(error);
  }
}

/** #15: pulls a queued item back to the backlog, with Undo. */
async function pullBack(page: RepoPage, id: string, title: string, threadId: string) {
  try {
    await queueBacklogItem(page.app, id, null);
    undoable("Pulled back", title, () => queueBacklogItem(page.app, id, threadId));
  } catch (error) {
    failToast(error);
  }
}

/** #15: what Undo sends to put an item back as it was: its lane, agent and queue. */
const restoreOf = (item: BacklogItem) => ({
  lane: item.lane,
  agent: (item.agent as AgentRole | null) ?? null,
  queuedFor: item.queuedFor?.threadId ?? null,
});

/** #15: gives a Now item to an agent (or nobody) from its chip, with Undo. */
async function assignItem(page: RepoPage, item: BacklogItem, role: AgentRole | null) {
  try {
    await assignBacklogItem(page.app, item.id, role);
    const name = CHIP_ROLES.find((entry) => entry.role === role)?.label;
    undoable(name ? `Given to ${name}` : "Nobody has it", item.title, () =>
      moveBacklogItem(page.app, item.id, restoreOf(item)),
    );
  } catch (error) {
    failToast(error);
  }
}

/** A backlog item of the page by id, in any lane. */
const itemById = (page: RepoPage, id: string): BacklogItem | null =>
  LANES.flatMap((lane) => page.backlog[lane.id]).find((item) => item.id === id) ?? null;

/**
 * #15: a native HTML5 drop target for a dragged backlog row: highlighted while one hovers it,
 * inert when `enabled` is false. `onDrop` gets the dragged item, looked up on `page`.
 */
function useDropTarget(enabled: boolean, page: RepoPage, onDrop: (item: BacklogItem) => void) {
  const [over, setOver] = useState(false);
  const accepts = (event: DragEvent) => enabled && event.dataTransfer.types.includes(DRAG_TYPE);
  return {
    over: enabled && over,
    props: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!accepts(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        setOver(false);
        if (!accepts(event)) return;
        event.preventDefault();
        event.stopPropagation();
        const item = itemById(page, event.dataTransfer.getData(DRAG_TYPE));
        if (item) onDrop(item);
      },
    },
  };
}

/**
 * Now and Next with drag to reorder or move, the menu as the keyboard way (move, reorder, assign
 * to an agent), and Undo; Later and Parked take drops; an add box.
 */
function BacklogColumn(props: {
  readonly page: RepoPage;
  readonly dragging: BacklogItem | null;
  readonly onDragging: (item: BacklogItem | null) => void;
}) {
  const { page } = props;
  const [unfolded, setUnfolded] = useState<ReadonlySet<BacklogLane>>(new Set());
  const nowMs = Date.parse(useNowMinute());
  const targets = page.roster.flatMap((agent) => {
    const chat = agentChat(agent, nowMs);
    return chat ? [{ name: agent.name, threadId: chat.threadId }] : [];
  });

  /** Puts an item in `lane`, before `before` (null: the end, or the top from another lane). */
  const place = async (item: BacklogItem, lane: BacklogLane, before: string | null) => {
    const from = page.backlog[item.lane].map((entry) => entry.id);
    const to = page.backlog[lane].map((entry) => entry.id);
    const crossing = lane !== item.lane;
    const order =
      crossing && before === null ? null : droppedOrder(page.backlog[lane], item.id, before);
    if (!crossing && order === null) return;
    try {
      if (crossing) await moveBacklogItem(page.app, item.id, { lane, position: "top" });
      if (order) await orderLane(page.app, lane, order);
      // Undo puts it back where it was: its old lane, in its old place, with who had it.
      undoable(crossing ? `Moved to ${laneLabel(lane)}` : "Reordered", item.title, () =>
        crossing
          ? moveBacklogItem(page.app, item.id, restoreOf(item)).then(() =>
              orderLane(page.app, item.lane, from),
            )
          : orderLane(page.app, lane, to),
      );
    } catch (error) {
      failToast(error);
    }
  };
  const nudge = async (item: BacklogItem, by: -1 | 1) => {
    const lane = page.backlog[item.lane];
    const next = nudged(lane, item.id, by);
    if (!next) return;
    const before = lane.map((entry) => entry.id);
    try {
      await orderLane(page.app, item.lane, next);
      undoable(by < 0 ? "Moved up" : "Moved down", item.title, () =>
        orderLane(page.app, item.lane, before),
      );
    } catch (error) {
      failToast(error);
    }
  };

  const lane = (id: "now" | "next") => {
    const all = page.backlog[id];
    const shown = unfolded.has(id) ? all : all.slice(0, LANE_PREVIEW);
    return (
      <LaneDrop
        key={id}
        page={page}
        enabled={props.dragging !== null}
        onDrop={(item) => void place(item, id, null)}
      >
        <ColumnTitle title={id === "now" ? "Backlog · Now" : "Next"} count={all.length} />
        {all.length === 0 ? (
          <p className="rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">
            {props.dragging
              ? `Drop here to move to ${laneLabel(id)}`
              : id === "now"
                ? "Nothing in Now. Move one up from Next."
                : "Nothing in Next."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {shown.map((item, index) => (
              <li key={item.id}>
                <BacklogRow
                  page={page}
                  item={item}
                  queuedOn={queuedAgentName(page.roster, item)}
                  chip={id === "now" ? nowChip(page.roster, item, nowMs) : null}
                  onAssign={(role) => void assignItem(page, item, role)}
                  first={index === 0}
                  last={index === all.length - 1}
                  targets={targets}
                  dragging={props.dragging}
                  onDragStart={() => props.onDragging(item)}
                  onDragEnd={() => props.onDragging(null)}
                  onDropBefore={(dropped) => void place(dropped, id, item.id)}
                  onMove={(to) => void place(item, to, null)}
                  onNudge={(by) => void nudge(item, by)}
                  onQueue={(target) => void queueItem(page, item, target.threadId, target.name)}
                  onPullBack={() =>
                    item.queuedFor &&
                    void pullBack(page, item.id, item.title, item.queuedFor.threadId)
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {shown.length < all.length ? (
          <Button
            size="xs"
            variant="ghost"
            className="mt-1"
            onClick={() => setUnfolded((open) => new Set([...open, id]))}
          >
            Show all {all.length}
          </Button>
        ) : null}
      </LaneDrop>
    );
  };

  return (
    <section className="flex flex-col gap-3">
      {lane("now")}
      {lane("next")}
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {(["later", "parked"] as const).map((id) => (
          <LaneChip
            key={id}
            page={page}
            label={`${laneLabel(id)} ${page.backlog[id].length}`}
            hint={id === "parked" ? "drop to hold it back from every chat" : "drop to move here"}
            enabled={props.dragging !== null && props.dragging.lane !== id}
            onDrop={(item) => void place(item, id, null)}
          />
        ))}
        <span>
          Done {page.backlog.done.length}{" "}
          <span className="text-muted-foreground/80">(under More)</span>
        </span>
      </div>
      <AddBacklog app={page.app} />
      {props.dragging ? (
        // #15: Later and Parked sit below a long Next, off-screen while a Now row is dragged, so
        // a drop bar stays in view at the bottom for as long as the drag lasts.
        <div
          role="group"
          aria-label="Drop to move"
          className="fixed inset-x-0 bottom-4 z-50 flex justify-center gap-2 px-4"
        >
          {(["next", "later", "parked"] as const)
            .filter((id) => id !== props.dragging?.lane)
            .map((id) => (
              <DropBarTarget
                key={id}
                page={page}
                label={laneLabel(id)}
                hint={id === "parked" ? "hold it back from every chat" : "move it here"}
                onDrop={(item) => void place(item, id, null)}
              />
            ))}
        </div>
      ) : null}
    </section>
  );
}

/** #15: one lane of the drag's drop bar: a big target that stays on screen. */
function DropBarTarget(props: {
  readonly page: RepoPage;
  readonly label: string;
  readonly hint: string;
  readonly onDrop: (item: BacklogItem) => void;
}) {
  const drop = useDropTarget(true, props.page, props.onDrop);
  return (
    <div
      {...drop.props}
      className={cn(
        "flex min-w-44 flex-col items-center rounded-xl border-2 border-dashed border-primary/50 bg-card px-5 py-3 shadow-lg",
        drop.over && "border-primary bg-primary/10 ring-2 ring-primary",
      )}
    >
      <span className="text-sm font-semibold">{props.label}</span>
      <span className="text-xs text-muted-foreground">{props.hint}</span>
    </div>
  );
}

/** A lane (Now, Next) as a drop target: dropped on its empty space, an item goes to its end. */
function LaneDrop(props: {
  readonly page: RepoPage;
  readonly enabled: boolean;
  readonly onDrop: (item: BacklogItem) => void;
  readonly children: ReactNode;
}) {
  const drop = useDropTarget(props.enabled, props.page, props.onDrop);
  return (
    <div
      {...drop.props}
      className={cn(
        "rounded-lg",
        drop.over && "bg-primary/5 outline-2 outline-primary/40 outline-dashed",
      )}
    >
      {props.children}
    </div>
  );
}

/** Later and Parked: counted, and drop targets while a row is dragged. */
function LaneChip(props: {
  readonly page: RepoPage;
  readonly label: string;
  readonly hint: string;
  readonly enabled: boolean;
  readonly onDrop: (item: BacklogItem) => void;
}) {
  const drop = useDropTarget(props.enabled, props.page, props.onDrop);
  return (
    <span
      {...drop.props}
      className={cn(
        "rounded-md border border-transparent px-1.5 py-0.5",
        props.enabled && "border-dashed border-primary/50 text-foreground",
        drop.over && "bg-primary/10 ring-2 ring-primary",
      )}
    >
      {props.label}
      {props.enabled ? ` · ${props.hint}` : ""}
    </span>
  );
}

function BacklogRow(props: {
  readonly page: RepoPage;
  readonly item: BacklogItem;
  /** The agent it is queued on, by name. */
  readonly queuedOn: string | null;
  /** #15: on a Now row, who has it (a chip that changes it). */
  readonly chip: NowChip | null;
  readonly onAssign: (role: AgentRole | null) => void;
  readonly first: boolean;
  readonly last: boolean;
  readonly targets: ReadonlyArray<{ readonly name: string; readonly threadId: string }>;
  readonly dragging: BacklogItem | null;
  readonly onDragStart: () => void;
  readonly onDragEnd: () => void;
  readonly onDropBefore: (item: BacklogItem) => void;
  readonly onMove: (lane: BacklogLane) => void;
  readonly onNudge: (by: -1 | 1) => void;
  readonly onQueue: (target: { readonly name: string; readonly threadId: string }) => void;
  readonly onPullBack: () => void;
}) {
  const { item } = props;
  const self = props.dragging?.id === item.id;
  const drop = useDropTarget(props.dragging !== null && !self, props.page, props.onDropBefore);
  return (
    <div
      {...drop.props}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, item.id);
        event.dataTransfer.setData("text/plain", item.title);
        event.dataTransfer.effectAllowed = "move";
        props.onDragStart();
      }}
      onDragEnd={props.onDragEnd}
      className={cn(
        "flex cursor-grab items-center gap-1.5 rounded-lg border bg-card py-1.5 ps-1 pe-1 active:cursor-grabbing",
        self && "opacity-50",
        drop.over && "border-t-2 border-t-primary",
      )}
    >
      <GripVerticalIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{item.title}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className={cn(
              "rounded px-1 text-2xs font-semibold",
              KIND_TONE[item.kind] ?? "bg-muted text-muted-foreground",
            )}
          >
            {item.kind}
            {item.count > 1 ? ` ×${item.count}` : ""}
          </span>
          {props.chip ? (
            <AgentChipPicker page={props.page} chip={props.chip} onAssign={props.onAssign} />
          ) : props.queuedOn ? (
            <span className="flex shrink-0 items-center gap-0.5 rounded bg-primary/10 px-1 text-2xs font-semibold text-primary">
              <ClockIcon className="size-3" /> Queued · {props.queuedOn}
            </span>
          ) : null}
          <span className="truncate">
            {props.chip ? null : item.agent ? `${item.agent} · ` : null}
            <SourceText source={item.source} />
          </span>
        </span>
      </span>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Move or assign ${item.title}`}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            />
          }
        >
          <EllipsisIcon className="size-4" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem disabled={props.first} onClick={() => props.onNudge(-1)}>
            <ArrowUpIcon /> Move up
          </MenuItem>
          <MenuItem disabled={props.last} onClick={() => props.onNudge(1)}>
            <ArrowDownIcon /> Move down
          </MenuItem>
          <MenuSeparator />
          {MOVABLE_LANES.filter((lane) => lane !== item.lane).map((lane) => (
            <MenuItem key={lane} onClick={() => props.onMove(lane)}>
              Move to {laneLabel(lane)}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuGroup>
            <MenuGroupLabel>Assign to… (for its downtime)</MenuGroupLabel>
            {props.targets.length === 0 ? (
              <MenuItem disabled>No agent has a live chat</MenuItem>
            ) : (
              props.targets.map((target) => (
                <MenuItem
                  key={target.threadId}
                  disabled={item.queuedFor?.threadId === target.threadId}
                  onClick={() => props.onQueue(target)}
                >
                  <ClockIcon /> {target.name}
                </MenuItem>
              ))
            )}
            {item.queuedFor ? (
              <MenuItem onClick={props.onPullBack}>
                <XIcon /> Pull back from the queue
              </MenuItem>
            ) : null}
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/**
 * #15: a Now row's agent: Front-end, Developer, Maintenance or Nobody. Picking one queues it on
 * that agent's live chat; one with no live chat says so, with Start chat.
 */
function AgentChipPicker(props: {
  readonly page: RepoPage;
  readonly chip: NowChip;
  readonly onAssign: (role: AgentRole | null) => void;
}) {
  const { chip, page } = props;
  const router = useRouter();
  const agent = page.roster.find((entry) => entry.role === chip.role);
  const start = chip.noLiveChat && agent ? startAgentLink(page, agent) : null;
  const name = CHIP_ROLES.find((entry) => entry.role === chip.role)?.label;
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Who has it: ${chip.label}. Change`}
              className={cn(
                "flex cursor-pointer items-center gap-0.5 rounded px-1 text-2xs font-semibold",
                chip.role === null
                  ? "border border-dashed text-muted-foreground hover:bg-muted"
                  : chip.noLiveChat
                    ? "bg-warning/15 text-warning-foreground hover:bg-warning/25"
                    : "bg-primary/10 text-primary hover:bg-primary/20",
              )}
            />
          }
        >
          {chip.label.endsWith("queued") ? <ClockIcon className="size-3" /> : null}
          {chip.label}
          <ChevronDownIcon className="size-3" />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuGroup>
            <MenuGroupLabel>Who has it</MenuGroupLabel>
            {CHIP_ROLES.map((entry) => (
              <MenuItem
                key={entry.role}
                disabled={entry.role === chip.role}
                onClick={() => props.onAssign(entry.role)}
              >
                {entry.label}
              </MenuItem>
            ))}
            <MenuItem disabled={chip.role === null} onClick={() => props.onAssign(null)}>
              Nobody
            </MenuItem>
          </MenuGroup>
        </MenuPopup>
      </Menu>
      {chip.noLiveChat ? (
        <span className="flex items-center gap-1 text-2xs whitespace-nowrap text-muted-foreground">
          No live {name} chat ·
          <button
            type="button"
            disabled={start === null}
            className="cursor-pointer font-semibold text-primary hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
            onClick={() => start && router.history.push(start)}
          >
            Start chat
          </button>
        </span>
      ) : null}
    </span>
  );
}

/** Add an error, update, feedback or idea to Next. */
function AddBacklog(props: { readonly app: string }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("idea");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        setBusy(true);
        void addBacklog(props.app, {
          title: title.trim(),
          kind,
          lane: "next",
          source: "Rigo (desktop)",
        })
          .then(() => {
            setTitle("");
            toastManager.add({ type: "success", title: "Added to Next" });
          })
          .catch(failToast)
          .finally(() => setBusy(false));
      }}
    >
      <select
        aria-label="Kind"
        value={kind}
        onChange={(event) => setKind(event.target.value as (typeof KINDS)[number])}
        className="h-8 rounded-md border bg-background px-1.5 text-sm"
      >
        {KINDS.map((entry) => (
          <option key={entry} value={entry}>
            {entry}
          </option>
        ))}
      </select>
      <Input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Add an error, update, feedback or idea…"
        aria-label="Add to the backlog"
        className="h-8 flex-1"
      />
      <Button type="submit" size="sm" variant="outline" disabled={busy || !title.trim()}>
        Add
      </Button>
    </form>
  );
}

/** A chat's open Work Items, read live (one store per chat); handed up as they load. */
function ChatItems(props: {
  readonly threadId: string;
  readonly render: (items: ReturnType<typeof useWorkItems>["items"]) => ReactNode;
}) {
  const { items } = useWorkItems(props.threadId);
  return props.render(items);
}

/**
 * The repo's open Work Items across its chats (the hub's items-home names them): Rigo's move
 * first with its #7 status pill, the agent's greyed under its dot (#10). A row opens the item.
 */
function WorkItemsColumn(props: { readonly app: string }) {
  const home = useItemsHome();
  const chats = home?.repos.find((repo) => repo.app === props.app)?.chats ?? [];
  // Each chat's items come from its own store; nest one reader per chat, then draw them together.
  const collect = (
    at: number,
    acc: ReadonlyArray<Parameters<typeof repoWorkItems>[0][number]>,
  ): ReactNode => {
    const chat = chats[at];
    if (!chat) return <WorkItemsList rows={repoWorkItems(acc)} loading={home === null} />;
    return (
      <ChatItems
        threadId={chat.threadId}
        render={(items) =>
          collect(at + 1, [
            ...acc,
            {
              threadId: chat.threadId,
              environmentId: chat.environmentId,
              chat: chat.chat,
              items,
            },
          ])
        }
      />
    );
  };
  return <section>{collect(0, [])}</section>;
}

function WorkItemsList(props: {
  readonly rows: ReadonlyArray<RepoItemRow>;
  readonly loading: boolean;
}) {
  const openItem = useOpenItem();
  const itemLink = useItemHref();
  const mine = props.rows.filter((row) => !row.muted);
  const agents = props.rows.filter((row) => row.muted);
  const row = (entry: RepoItemRow) => (
    <li key={`${entry.threadId}:${entry.item.id}`}>
      <a
        href={itemLink(entry.threadId, entry.environmentId, entry.item.number)}
        onClick={linkClick(() => openItem(entry, entry.item.number))}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 border-b py-2 text-left text-sm last:border-b-0 hover:bg-muted/50",
          entry.muted && "opacity-55 grayscale",
        )}
      >
        <span className="w-9 shrink-0 font-semibold text-muted-foreground">
          #{entry.item.number}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{entry.item.title}</span>
          {entry.chat ? (
            <span className="block truncate text-2xs text-muted-foreground">{entry.chat}</span>
          ) : null}
        </span>
        <StatusPill
          move={entry.item.summary.move}
          wontDo={entry.item.summary.wontDo}
          toTest={entry.item.summary.toTest}
          changeable={false}
        />
      </a>
    </li>
  );
  return (
    <>
      <ColumnTitle title="Work Items" count={props.rows.length} end="open" />
      {props.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">
          {props.loading ? "Loading…" : "No open Work Items."}
        </p>
      ) : (
        <div className="rounded-xl border bg-card px-3">
          {mine.length > 0 ? <ul>{mine.map(row)}</ul> : null}
          {agents.length > 0 ? (
            <>
              <p className="flex items-center gap-1.5 border-t pt-2 text-2xs font-semibold text-muted-foreground uppercase first:border-t-0">
                <AgentDot /> Agent on it · {agents.length}
              </p>
              <ul>{agents.map(row)}</ul>
            </>
          ) : null}
        </div>
      )}
    </>
  );
}

/** Tickets shown in the row above the agents before See all (#35). */
const TICKETS_SHOWN = 3;

/**
 * Open tickets above the agents (#35): one row of cards, each with Close one tap away; a click
 * opens it in the panel. More than fit: See all opens a pop-up with every open ticket.
 */
function TicketsColumn(props: { readonly page: RepoPage }) {
  const [, setTicket] = useRepoTicket();
  const [all, setAll] = useState(false);
  const [filing, setFiling] = useState(false);
  const now = new Date(useNowMinute());
  const open = props.page.tickets.filter((ticket) => ticket.state !== "closed");
  const closed = props.page.tickets.length - open.length;
  const cards = (list: typeof open, onOpen?: () => void) =>
    list.map((ticket) => (
      <li key={ticket.id}>
        <TicketCard
          ticket={ticket}
          now={now}
          onOpen={() => {
            onOpen?.();
            setTicket(ticket.id);
          }}
        />
      </li>
    ));
  return (
    <section>
      <ColumnTitle
        title="Open tickets"
        count={open.length}
        end={
          <span className="flex items-center gap-3">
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
            {/* #56: the same New ticket form as Home, with this repo already chosen. */}
            <Button size="xs" onClick={() => setFiling(true)}>
              <TicketPlusIcon /> New ticket
            </Button>
          </span>
        }
      />
      {open.length === 0 ? (
        <p className="rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">
          No open tickets.
        </p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-3">{cards(open.slice(0, TICKETS_SHOWN))}</ul>
      )}
      <Dialog open={all} onOpenChange={setAll}>
        <DialogPopup className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Open tickets · {props.page.app}</DialogTitle>
            <DialogDescription>
              {open.length} open. Click one to open it beside the page.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <ul className="flex flex-col gap-2">{cards(open, () => setAll(false))}</ul>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
      {filing ? (
        <PhoneNewTicket
          panel
          app={props.page.app}
          onClose={() => {
            setFiling(false);
            void refreshRepoPage(props.page.app);
          }}
        />
      ) : null}
    </section>
  );
}

/** #17: a backlog row's source; "Ticket <id>" opens that ticket in the panel. */
function SourceText(props: { readonly source: string | null }) {
  const [, setTicket] = useRepoTicket();
  const id = ticketInSource(props.source);
  if (!props.source) return null;
  if (!id) return <>{props.source}</>;
  return (
    <button
      type="button"
      draggable={false}
      onClick={(event) => {
        event.stopPropagation();
        setTicket(id);
      }}
      className="cursor-pointer text-info underline-offset-2 hover:underline"
    >
      {props.source}
    </button>
  );
}

function TicketCard(props: {
  readonly ticket: RepoTicket;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const { ticket } = props;
  const links = useRepoLinks();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const close = async (outcome: string) => {
    setBusy(true);
    await settle(
      async () => {
        try {
          await closeTicket(ticket, outcome);
          await refreshRepoPage(ticket.app);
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
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-3 py-2 transition-colors hover:border-ring/60">
      <a
        href={links.href(ticket.app, ticket.id)}
        aria-label={`Open ticket: ${ticket.title}`}
        onClick={linkClick(props.onOpen)}
        className="flex w-full cursor-pointer flex-col gap-1 text-left"
      >
        <span className="flex items-center gap-1.5">
          <TypeChip type={ticketType(ticket.type)} />
          <span
            className={cn(
              "rounded-full px-1.5 text-2xs leading-4 font-semibold",
              ticket.state === "you"
                ? "bg-destructive/12 text-destructive"
                : ticket.state === "working"
                  ? "bg-info/12 text-info-foreground"
                  : "bg-muted text-muted-foreground",
            )}
          >
            {TICKET_STATE[ticket.state] ?? ticket.state}
          </span>
        </span>
        <span className="flex items-start gap-1 text-sm font-semibold hover:text-primary">
          {ticket.title}
          <ChevronRightIcon className="mt-0.5 ms-auto size-4 shrink-0 text-muted-foreground" />
        </span>
      </a>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {[ticket.who, timeAgo(ticket.createdAt, props.now), ticket.waitingFor]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={<Button size="xs" variant="outline" aria-label={`Close ${ticket.title}`} />}
          >
            <CircleCheckBigIcon /> Close
          </PopoverTrigger>
          <PopoverPopup align="end" className="w-80">
            <TicketClose busy={busy} onClose={(outcome) => void close(outcome)} />
          </PopoverPopup>
        </Popover>
      </span>
    </div>
  );
}

/** About and objectives, the other lanes, where it lives and older chats: read-only, folded. */
function More(props: { readonly page: RepoPage }) {
  const { page } = props;
  const nowMs = Date.parse(useNowMinute());
  const openChat = useOpenChat();
  const list = (items: ReadonlyArray<BacklogItem>) =>
    items.length === 0 ? (
      <span className="text-muted-foreground">Nothing here.</span>
    ) : (
      items.map((item) => (
        <span key={item.id} className="border-t py-1.5 first:border-t-0">
          {item.title}
        </span>
      ))
    );
  // Every chat of the repo's agents except the one each agent's buttons use.
  const older = page.roster.flatMap((agent) => {
    const best = agentChat(agent, nowMs)?.threadId;
    return agent.chats
      .filter((chat) => chat.threadId !== best)
      .map((chat) => ({ agent: agent.name, chat }));
  });
  return (
    <section>
      <ColumnTitle title="More" />
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        <Folded title="About & objectives">
          {page.vision ? <p>{page.vision}</p> : null}
          {page.goals ? <p className="text-muted-foreground">{page.goals}</p> : null}
          {(["now", "next", "later"] as const).map((when) => (
            <div key={when} className="flex flex-col">
              <span className="text-xs font-semibold text-muted-foreground uppercase">{when}</span>
              {page.objectives[when].length === 0 ? (
                <span className="text-muted-foreground">None.</span>
              ) : (
                page.objectives[when].map((objective) => <span key={objective}>{objective}</span>)
              )}
            </div>
          ))}
        </Folded>
        <Folded title="Where it lives">
          <span>Machine: {page.machine ?? "not set"}</span>
          <span>Repo: {page.repo ?? "not set"}</span>
        </Folded>
        <Folded title={`Older chats · ${older.length}`}>
          {older.length === 0 ? (
            <span className="text-muted-foreground">None.</span>
          ) : (
            older.map(({ agent, chat }) => (
              <a
                key={chat.threadId}
                href={chatHref(chat.threadId, chat.environmentId ?? null)}
                onClick={linkClick(() => openChat(chat.threadId, chat.environmentId ?? null))}
                className="cursor-pointer border-t py-1.5 text-left first:border-t-0 hover:underline"
              >
                <span className="block text-2xs text-muted-foreground">{agent}</span>
                {chatWhere(chat)}
              </a>
            ))
          )}
        </Folded>
        <Folded title={`Later · ${page.backlog.later.length}`}>{list(page.backlog.later)}</Folded>
        <Folded title={`Parked · ${page.backlog.parked.length}`}>
          {list(page.backlog.parked)}
        </Folded>
        <Folded title={`Done · ${page.backlog.done.length}`}>{list(page.backlog.done)}</Folded>
      </div>
    </section>
  );
}
