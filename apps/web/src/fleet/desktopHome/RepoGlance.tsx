import { useRouter } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PlusIcon,
  RocketIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";

import { OtherChatsList, SupportChatsList } from "../chatRole/ChatRoleSelect";
import { ChatPopup, type PopupChat } from "../chatPopup/ChatPopup";
import { useHubUpdates } from "../machines/machineUpdates";
import { failToast } from "../phoneNow/phoneParts";
import { chatWhere } from "../phoneRepos/chatPresence";
import {
  type Agent,
  type AgentChat,
  agentChat,
  agentLine,
  agentLook,
  type RepoPage,
  startAgentLink,
} from "../phoneRepos/phoneReposData";
import { AskCard } from "../workItems/AgentAsksView";
import { Linked } from "../workItems/LinkedText";
import { AGENT_ASKS_ID, type Deploy, timeAgo } from "../workItems/workItems";
import { changeWorkItems, useWorkItems } from "../workItems/workItemsStore";
import { HomeItems } from "./ChatItemsPane";
import { linkClick } from "../fleetLinks";
import { useRepoItemsLinks } from "../repoItems/useRepoItemsLinks";
import { LOOK_DOT, useOpenItem } from "./desktopParts";
import { cardThreadIds, type ChatData, RepoCards, useRepoCards } from "./RepoCards";
import {
  type AgentGlance,
  agentGlance,
  type DeployGlance,
  deployGlance,
  type GlanceRow,
  type MachineState,
  machineStates,
} from "./repoGlance.logic";

/**
 * Fleet fork: the agents-first repo page, behind its release flag. Row 1: the tickets, then
 * the summary numbers and the deploy box. Row 2: one card per agent, each a glance that opens a
 * pop-up with its detail; a row in that pop-up (a question, an alert, a helper) opens its own.
 * Backlog and Work Items sit behind buttons in the page header (DesktopRepoPage), unchanged.
 */
export function RepoGlance(props: {
  readonly page: RepoPage;
  readonly nextStep: ReactNode;
  readonly tickets: ReactNode;
  readonly more: ReactNode;
}) {
  const nowMs = Date.parse(useNowMinute());
  // The cards also read each open ticket's chat.
  const cards = useRepoCards();
  const threadIds = cards
    ? cardThreadIds(props.page, nowMs)
    : [
        ...new Set(
          props.page.roster.flatMap((agent) => {
            const chat = agentChat(agent, nowMs);
            return chat ? [chat.threadId] : [];
          }),
        ),
      ];
  return (
    <WithChats threadIds={threadIds}>
      {(data) => <GlanceBody {...props} data={data} nowMs={nowMs} cards={cards} />}
    </WithChats>
  );
}

/** Each agent chat's Work Items, read live (one store per chat), handed down together. */
function WithChats(props: {
  readonly threadIds: ReadonlyArray<string>;
  readonly children: (data: ReadonlyMap<string, ChatData>) => ReactNode;
}) {
  const collect = (at: number, acc: ReadonlyMap<string, ChatData>): ReactNode => {
    const threadId = props.threadIds[at];
    if (threadId === undefined) return props.children(acc);
    return (
      <ChatReader
        key={threadId}
        threadId={threadId}
        render={(data) => collect(at + 1, new Map([...acc, [threadId, data]]))}
      />
    );
  };
  return <>{collect(0, new Map())}</>;
}

function ChatReader(props: {
  readonly threadId: string;
  readonly render: (data: ChatData) => ReactNode;
}) {
  const { items, meta, loaded } = useWorkItems(props.threadId);
  return <>{props.render({ items, meta, loaded })}</>;
}

interface AgentView {
  readonly agent: Agent;
  readonly chat: AgentChat | null;
  readonly glance: AgentGlance | null;
  readonly loaded: boolean;
}

function GlanceBody(props: {
  readonly page: RepoPage;
  readonly nextStep: ReactNode;
  readonly tickets: ReactNode;
  readonly more: ReactNode;
  readonly data: ReadonlyMap<string, ChatData>;
  readonly nowMs: number;
  readonly cards: boolean;
}) {
  const { page, data, nowMs } = props;
  const now = new Date(nowMs);
  const views: ReadonlyArray<AgentView> = page.roster.map((agent) => {
    const chat = agentChat(agent, nowMs);
    const read = chat ? data.get(chat.threadId) : undefined;
    return {
      agent,
      chat,
      glance: read ? agentGlance(read.items, read.meta, now) : null,
      loaded: read?.loaded ?? false,
    };
  });
  const deploys = deployGlance([...data.values()].map((entry) => entry.meta));
  const machines = machineStates(useHubUpdates(), nowMs);
  const glances = views.flatMap((view) => (view.glance ? [view.glance] : []));
  const ticketsOnYou = page.tickets.filter((ticket) => ticket.state === "you").length;
  const stats = {
    needsYou: glances.reduce((sum, g) => sum + g.needsYou.length, 0) + ticketsOnYou,
    helpers: glances.reduce((sum, g) => sum + g.helpers.length, 0),
    building: glances.reduce((sum, g) => sum + g.helpers.filter((h) => !h.waiting).length, 0),
    open: glances.reduce((sum, g) => sum + g.open, 0),
    toTest: glances.reduce((sum, g) => sum + g.counts.test, 0),
    now: page.backlog.now.length,
    backlog: page.backlog.now.length + page.backlog.next.length + page.backlog.later.length,
  };
  const summary = (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Summary">
      <h2 className="text-sm font-semibold">Summary</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat value={stats.needsYou} label="need you" tone="you" />
        <Stat
          value={stats.helpers}
          label={`helper${stats.helpers === 1 ? "" : "s"} · ${stats.building} building`}
        />
        <Stat
          value={stats.open}
          label={`open item${stats.open === 1 ? "" : "s"} · ${stats.toTest} to test`}
        />
        <Stat value={stats.now} label={`backlog Now · ${stats.backlog} open`} />
      </div>
      <DeployBox deploys={deploys} machines={machines} now={now} />
    </section>
  );
  // Agents, then tickets, as one kind of card; the summary and deploys below them.
  if (props.cards)
    return (
      <>
        {props.nextStep}
        <RepoCards page={page} data={data} nowMs={nowMs} />
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          {summary}
          <div className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">Other chats</h2>
            <OtherChatsCard page={page} />
          </div>
        </div>
        {props.more}
      </>
    );
  return (
    <>
      {props.nextStep}
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <div className="min-w-0">{props.tickets}</div>
        {summary}
      </div>
      <section aria-label="Agents">
        <h2 className="mb-1.5 text-sm font-semibold">Agents</h2>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {views.map((view) => (
            <AgentGlanceCard key={view.agent.role} page={page} view={view} now={now} />
          ))}
          <OtherChatsCard page={page} />
        </div>
      </section>
      {props.more}
    </>
  );
}

function Stat(props: { readonly value: number; readonly label: string; readonly tone?: "you" }) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2">
      <div
        className={cn(
          "text-2xl leading-tight font-bold",
          props.tone === "you" && props.value > 0 && "text-guest-foreground",
        )}
      >
        {props.value}
      </div>
      <div className="truncate text-xs text-muted-foreground">{props.label}</div>
    </div>
  );
}

const ROLE_INITIALS: Record<Agent["role"], string> = {
  frontend: "FE",
  developer: "DV",
  maintenance: "MA",
};

function Avatar(props: { readonly text: string; readonly muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold",
        props.muted ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
      )}
    >
      {props.text}
    </span>
  );
}

function CountPill(props: {
  readonly count: number;
  readonly label: string;
  readonly tone: "you" | "alert" | "info" | "plain";
}) {
  return (
    <span
      className={cn(
        "rounded-full px-2 text-2xs leading-5 font-semibold whitespace-nowrap",
        props.tone === "you" && props.count > 0 && "bg-guest/15 text-guest-foreground",
        props.tone === "alert" && props.count > 0 && "bg-destructive/12 text-destructive",
        props.tone === "info" && props.count > 0 && "bg-info/12 text-info-foreground",
        (props.tone === "plain" || props.count === 0) && "bg-muted text-muted-foreground",
      )}
    >
      {props.count} {props.label}
    </span>
  );
}

/** One agent at a glance; the whole card opens its pop-up. */
function AgentGlanceCard(props: {
  readonly page: RepoPage;
  readonly view: AgentView;
  readonly now: Date;
}) {
  const { agent, chat, glance } = props.view;
  const nowMs = props.now.getTime();
  const look = agentLook(agent, nowMs);
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const start = startAgentLink(props.page, agent);
  if (!chat)
    return (
      <div className="flex flex-col gap-2 rounded-xl border bg-muted/40 p-3">
        <div className="flex items-center gap-2.5">
          <Avatar text={ROLE_INITIALS[agent.role]} muted />
          <div className="min-w-0">
            <div className="truncate font-semibold">{agent.name}</div>
            <div className="truncate text-xs text-muted-foreground">{agentLine(agent, nowMs)}</div>
          </div>
        </div>
        {agent.on ? (
          <p className="rounded-md bg-muted px-2 py-1.5 text-xs">
            <span className="block text-2xs font-bold tracking-wide text-muted-foreground uppercase">
              Last on
            </span>
            {agent.on}
          </p>
        ) : null}
        <div className="mt-auto">
          <Button
            size="sm"
            variant="outline"
            disabled={start === null}
            onClick={() => start && router.history.push(start)}
          >
            <PlusIcon /> Start chat
          </Button>
        </div>
      </div>
    );
  const top = glance?.needsYou[0] ?? null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open ${agent.name}`}
        className={cn(
          "flex min-h-56 cursor-pointer flex-col gap-2 rounded-xl border bg-card p-3 text-left transition-shadow hover:shadow-md",
          look === "waiting" && "border-warning/60",
        )}
      >
        <span className="flex items-center gap-2.5">
          <Avatar text={ROLE_INITIALS[agent.role]} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{agent.name}</span>
            <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", LOOK_DOT[look])} />
              {agentLine(agent, nowMs)}
            </span>
          </span>
        </span>
        {glance ? (
          <span className="flex flex-wrap gap-1">
            <CountPill count={glance.needsYou.length} label="need you" tone="you" />
            <CountPill
              count={glance.alerts.length}
              label={glance.alerts.length === 1 ? "alert" : "alerts"}
              tone="alert"
            />
            <CountPill
              count={glance.helpers.length}
              label={glance.helpers.length === 1 ? "helper" : "helpers"}
              tone="info"
            />
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            {props.view.loaded ? "No Work Items" : "Reading its Work Items…"}
          </span>
        )}
        {glance?.onNow || chat.on ? (
          <span className="rounded-md bg-muted/60 px-2 py-1.5 text-xs">
            <span className="block text-2xs font-bold tracking-wide text-muted-foreground uppercase">
              On now
            </span>
            <span className="line-clamp-2">{glance?.onNow ?? chat.on}</span>
          </span>
        ) : null}
        {top ? (
          <span className="border-s-3 border-guest ps-2 text-xs">
            <span className="font-semibold">Top for you: </span>
            <span className="line-clamp-2">
              {top.number ? `#${top.number} ` : ""}
              {top.title}
            </span>
          </span>
        ) : null}
        <span className="mt-auto flex items-center gap-2 text-2xs text-muted-foreground">
          {glance?.lastCheckIn
            ? `Last check-in ${timeAgo(glance.lastCheckIn, props.now)}`
            : chatWhere(chat)}
          <span className="ms-auto flex items-center font-semibold text-primary">
            Open <ChevronRightIcon className="size-3.5" />
          </span>
        </span>
      </button>
      <AgentDialog
        open={open}
        onClose={() => setOpen(false)}
        agent={agent}
        chat={chat}
        glance={glance}
        now={props.now}
        app={props.page.app}
      />
    </>
  );
}

const popupOf = (chat: AgentChat): PopupChat => ({
  threadId: chat.threadId,
  environmentId: chat.environmentId ?? null,
  title: chat.title || chat.on || chat.threadId.slice(0, 8),
});

/** The detail behind an agent's card: what needs Rigo, alerts, helpers, finished, counts. */
function AgentDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly agent: Agent;
  readonly chat: AgentChat;
  readonly glance: AgentGlance | null;
  readonly now: Date;
  /** the repo, for its Work Items page. */
  readonly app: string;
}) {
  const { agent, chat, glance } = props;
  const [row, setRow] = useState<GlanceRow | null>(null);
  const [peek, setPeek] = useState<PopupChat | null>(null);
  const [items, setItems] = useState(false);
  // the agent's Work Items on the repo's page of its own, filtered to its chat (flag on).
  const itemsPage = useRepoItemsLinks();
  const nowMs = props.now.getTime();
  const list = (title: string, rows: ReadonlyArray<GlanceRow>, tone: GlanceTone, empty: string) => (
    <section>
      <h3 className="mb-1 flex items-center gap-1.5 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
        {title} <CountPill count={rows.length} label="" tone={TONE_PILL[tone]} />
      </h3>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((entry) => (
            <li key={entry.key}>
              <RowButton row={entry} tone={tone} now={props.now} onOpen={() => setRow(entry)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup bottomStickOnMobile={false} className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2.5">
              <Avatar text={ROLE_INITIALS[agent.role]} />
              {agent.name}
            </span>
          </DialogTitle>
          <DialogDescription>
            {[
              chatWhere(chat),
              agentLine(agent, nowMs),
              glance?.lastCheckIn
                ? `last check-in ${timeAgo(glance.lastCheckIn, props.now)}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
          <div className="flex gap-1.5 pt-1">
            <Button size="sm" onClick={() => setPeek(popupOf(chat))}>
              <MessageSquareIcon /> Chat
            </Button>
            {itemsPage.on ? (
              <Button
                size="sm"
                variant="outline"
                render={<a href={itemsPage.href(props.app, `chat:${chat.threadId}`)} />}
                onClick={linkClick(() => itemsPage.open(props.app, `chat:${chat.threadId}`))}
              >
                <ListChecksIcon /> Work Items
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setItems(true)}>
                <ListChecksIcon /> Work Items
              </Button>
            )}
          </div>
        </DialogHeader>
        <DialogPanel>
          {glance ? (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-4">
                {list("Needs you", glance.needsYou, "you", "Nothing waits on you.")}
                {list("Alerts", glance.alerts, "alert", "No alerts.")}
              </div>
              <div className="flex flex-col gap-4">
                {list("Helpers", glance.helpers, "helper", "No helper is on an item.")}
                {glance.finished.length > 0
                  ? list("Finished today", glance.finished, "plain", "")
                  : null}
                <ItemsBar glance={glance} />
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Reading this chat's Work Items…</p>
          )}
        </DialogPanel>
        <RowDialog
          row={row}
          chat={chat}
          now={props.now}
          onClose={() => setRow(null)}
          onPeek={setPeek}
        />
        <ChatPopup chat={peek} onClose={() => setPeek(null)} />
        <ItemsDialog open={items} onClose={() => setItems(false)} chat={chat} />
      </DialogPopup>
    </Dialog>
  );
}

type GlanceTone = "you" | "alert" | "helper" | "plain";
const TONE_PILL = { you: "you", alert: "alert", helper: "info", plain: "plain" } as const;
const TONE_EDGE: Record<GlanceTone, string> = {
  you: "border-s-3 border-s-guest",
  alert: "border-s-3 border-s-destructive",
  helper: "",
  plain: "",
};

function RowButton(props: {
  readonly row: GlanceRow;
  readonly tone: GlanceTone;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const { row } = props;
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-background px-2 py-1.5 text-left text-sm hover:border-ring/60",
        TONE_EDGE[props.tone],
      )}
    >
      <span className="w-10 shrink-0 text-xs font-semibold text-muted-foreground">
        {row.number ? `#${row.number}` : row.kind === "question" ? "ask" : "·"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{row.title}</span>
        {row.detail ? (
          <span className="block truncate text-2xs text-muted-foreground">
            {row.waiting ? "Waiting · " : ""}
            {row.detail}
          </span>
        ) : null}
      </span>
      {row.at && props.tone === "helper" ? (
        <span className="shrink-0 text-2xs text-muted-foreground">
          {timeAgo(row.at, props.now)}
        </span>
      ) : null}
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

function ItemsBar(props: { readonly glance: AgentGlance }) {
  const { counts } = props.glance;
  const parts = [
    { n: counts.agent, label: "agent on it", className: "bg-info" },
    { n: counts.test, label: "to test", className: "bg-success" },
    { n: counts.waiting, label: "waiting", className: "bg-guest" },
    { n: counts.new, label: "new", className: "bg-muted-foreground/40" },
    { n: counts.parked, label: "parked", className: "bg-border" },
  ];
  return (
    <section>
      <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
        Work Items
      </h3>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        {parts.map((part) =>
          part.n > 0 ? (
            <span key={part.label} className={part.className} style={{ flex: part.n }} />
          ) : null,
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {[...parts.map((part) => `${part.n} ${part.label}`), `${counts.done} done`].join(" · ")}
      </p>
    </section>
  );
}

/** One question, alert or helper on top of the agent's pop-up: answer it, peek, or open it. */
function RowDialog(props: {
  readonly row: GlanceRow | null;
  readonly chat: AgentChat;
  readonly now: Date;
  readonly onClose: () => void;
  readonly onPeek: (chat: PopupChat) => void;
}) {
  const { row, chat } = props;
  const openItem = useOpenItem();
  const item = row?.item ?? null;
  const environmentId = chat.environmentId ?? null;
  const notes = item
    ? item.comments
        .filter((comment) => comment.by !== "rigo" && comment.kind === "note")
        .toReversed()
        .slice(0, 5)
    : [];
  const answer = async (text: string) => {
    if (!row?.question || !item) return;
    try {
      await changeWorkItems(chat.threadId, {
        op: "answer",
        item: item.general ? AGENT_ASKS_ID : item.id,
        question: row.question.id,
        answer: text,
      });
      toastManager.add({ type: "success", title: "Answer sent" });
      props.onClose();
    } catch (error) {
      failToast(error);
    }
  };
  const heading =
    row?.kind === "question"
      ? "Question"
      : row?.kind === "alert"
        ? "Alert"
        : row?.kind === "helper"
          ? "Helper"
          : row?.kind === "finished"
            ? "Finished"
            : "Needs you";
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup bottomStickOnMobile={false} className="sm:max-w-2xl">
        {row ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="me-2 text-xs font-semibold text-muted-foreground uppercase">
                  {heading}
                </span>
                {row.number ? `#${row.number} ` : ""}
                {row.kind === "question" ? "Agent asks" : row.title}
              </DialogTitle>
              {row.detail && row.kind !== "question" ? (
                <DialogDescription>{row.detail}</DialogDescription>
              ) : null}
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-3">
                {row.question ? (
                  <ul>
                    <AskCard question={row.question} onAnswer={answer} />
                  </ul>
                ) : null}
                {item && !item.general && item.forYou.next ? (
                  <p className="text-sm">
                    <span className="font-semibold">For you: </span>
                    <Linked text={item.forYou.next} />
                  </p>
                ) : null}
                {item?.progress ? (
                  <p className="text-sm">
                    <span className="font-semibold">Where it is: </span>
                    <Linked text={item.progress.text} />
                    <span className="text-muted-foreground">
                      {" "}
                      · {timeAgo(item.progress.at, props.now)}
                    </span>
                  </p>
                ) : null}
                {notes.length > 0 ? (
                  <section>
                    <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                      Recent notes
                    </h3>
                    <ul className="flex flex-col gap-1.5 border-s-2 ps-3">
                      {notes.map((note) => (
                        <li key={note.id} className="text-xs">
                          <span className="text-muted-foreground">
                            {timeAgo(note.at, props.now)} ·{" "}
                          </span>
                          <Linked text={note.text} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                <div className="flex flex-wrap gap-1.5 border-t pt-3">
                  {item?.helper ? (
                    <Button
                      size="sm"
                      onClick={() =>
                        props.onPeek({
                          threadId: item.helper!.thread,
                          environmentId,
                          title: `Helper · #${item.number} ${item.title}`,
                        })
                      }
                    >
                      <MessageSquareIcon /> Peek at the helper's chat
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => props.onPeek(popupOf(chat))}>
                      <MessageSquareIcon /> Peek at the chat
                    </Button>
                  )}
                  {item && !item.general ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        openItem({ threadId: chat.threadId, environmentId }, item.number)
                      }
                    >
                      <ListChecksIcon /> Open item #{item.number}
                    </Button>
                  ) : null}
                </div>
              </div>
            </DialogPanel>
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/** The agent chat's Work Items in a pop-up over the page. */
function ItemsDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly chat: AgentChat;
}) {
  const { chat } = props;
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        bottomStickOnMobile={false}
        className="flex h-[85dvh] w-full flex-col overflow-hidden sm:max-w-6xl"
      >
        {props.open ? (
          <HomeItems
            open={{
              kind: "items",
              threadId: chat.threadId,
              environmentId: chat.environmentId ?? null,
              item: null,
            }}
            title={chat.title || chat.threadId.slice(0, 8)}
            working={chat.state === "working"}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/** Support and other chats as one card; the role lists open in a pop-up. */
function OtherChatsCard(props: { readonly page: RepoPage }) {
  const [open, setOpen] = useState(false);
  const other = props.page.otherChats ?? [];
  const support = props.page.support ?? [];
  const working = other.filter((chat) => chat.working).length;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex cursor-pointer flex-col gap-2 rounded-xl border bg-muted/40 p-3 text-left hover:border-ring/60"
      >
        <span className="flex items-center gap-2.5">
          <Avatar text={String(other.length + support.length)} muted />
          <span className="min-w-0">
            <span className="block font-semibold">Other chats</span>
            <span className="block text-xs text-muted-foreground">
              {other.length} other · {support.length} support
            </span>
          </span>
        </span>
        <span className="flex flex-wrap gap-1">
          <CountPill count={working} label="working" tone="info" />
        </span>
        {other.length > 0 ? (
          <span className="line-clamp-3 text-xs text-muted-foreground">
            {other
              .slice(0, 5)
              .map((chat) => chat.title)
              .join(" · ")}
          </span>
        ) : null}
        <span className="mt-auto flex items-center justify-end text-2xs font-semibold text-primary">
          Open <ChevronRightIcon className="size-3.5" />
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup bottomStickOnMobile={false} className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Other chats · {props.page.app}</DialogTitle>
            <DialogDescription>Set a chat's role here.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <section>
                <h3 className="mb-1 text-sm font-semibold">Support · {support.length}</h3>
                <SupportChatsList page={props.page} />
              </section>
              <section>
                <h3 className="mb-1 text-sm font-semibold">Other chats · {other.length}</h3>
                <OtherChatsList page={props.page} />
              </section>
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

const MACHINE_DOT: Record<MachineState["tone"], string> = {
  ok: "bg-success",
  busy: "bg-info",
  behind: "bg-warning",
  off: "bg-border",
};

const deployTime = (deploy: Deploy) => deploy.finishedAt ?? deploy.startedAt ?? deploy.requestedAt;

/** The deploy box in row 1: the deploy going or the last one, approvals, and machines. */
function DeployBox(props: {
  readonly deploys: DeployGlance;
  readonly machines: ReadonlyArray<MachineState>;
  readonly now: Date;
}) {
  const { deploys, machines } = props;
  const [open, setOpen] = useState(false);
  const head = deploys.open ?? deploys.recent[0] ?? null;
  const batch = head ? deploys.batchOf(head) : null;
  const current = machines.filter((m) => m.tone === "ok").length;
  const others = machines.filter((m) => m.tone !== "ok");
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex cursor-pointer flex-col gap-1 rounded-xl border bg-card px-3 py-2 text-left hover:border-ring/60"
      >
        <span className="flex items-center gap-2 text-sm">
          <RocketIcon
            className={cn(
              "size-4 text-primary",
              deploys.open?.status === "running" && "animate-pulse",
            )}
          />
          <span className="font-semibold">Deploys</span>
          {head ? (
            <span
              className={cn(
                "rounded-full px-2 text-2xs leading-5 font-semibold",
                head.status === "failed"
                  ? "bg-destructive/12 text-destructive"
                  : head.status === "done"
                    ? "bg-success/12 text-success-foreground"
                    : "bg-info/12 text-info-foreground",
              )}
            >
              #{head.number} {STATUS_WORD[head.status]} {timeAgo(deployTime(head), props.now)}
            </span>
          ) : null}
          <span className="ms-auto text-2xs text-muted-foreground">
            {deploys.toApprove.length > 0
              ? `${deploys.toApprove.length} waiting for your approval`
              : "nothing waiting for approval"}{" "}
            ›
          </span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {head
            ? batch
              ? `Batch #${batch.number} · ${batch.summary}`
              : (head.summary ?? head.steps.at(-1)?.text ?? "")
            : "No deploys yet"}
        </span>
        {machines.length > 0 ? (
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
            <span className="flex items-center gap-1">
              <span aria-hidden className="size-2 rounded-full bg-success" /> {current}{" "}
              {current === 1 ? "machine" : "machines"} current
            </span>
            {others.map((m) => (
              <span key={m.machine} className="flex items-center gap-1">
                <span aria-hidden className={cn("size-2 rounded-full", MACHINE_DOT[m.tone])} />
                {m.machine}: {m.text.toLowerCase()}
              </span>
            ))}
          </span>
        ) : null}
      </button>
      <DeploysDialog
        open={open}
        onClose={() => setOpen(false)}
        deploys={deploys}
        machines={machines}
        now={props.now}
      />
    </>
  );
}

const STATUS_WORD: Record<Deploy["status"], string> = {
  requested: "asked for",
  running: "running",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
};

function DeploysDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly deploys: DeployGlance;
  readonly machines: ReadonlyArray<MachineState>;
  readonly now: Date;
}) {
  const { deploys } = props;
  const [picked, setPicked] = useState<string | null>(null);
  const shown =
    [deploys.open, ...deploys.recent].find((deploy) => deploy?.id === picked) ??
    deploys.open ??
    deploys.recent[0] ??
    null;
  const list = deploys.open ? [deploys.open, ...deploys.recent] : deploys.recent;
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup bottomStickOnMobile={false} className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Deploys</DialogTitle>
          <DialogDescription>
            Approve or deploy a batch from the dev thread's Work Items (Deploys).
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <section>
                <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                  Waiting for your approval
                </h3>
                {deploys.toApprove.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No batch waiting.</p>
                ) : (
                  <ul className="flex flex-col gap-1 text-sm">
                    {deploys.toApprove.map((batch) => (
                      <li
                        key={batch.id}
                        className="rounded-lg border border-s-3 border-s-guest px-2 py-1.5"
                      >
                        Batch #{batch.number}: {batch.summary}
                      </li>
                    ))}
                  </ul>
                )}
                {deploys.approved.length > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Approved, not yet deployed:{" "}
                    {deploys.approved.map((batch) => `#${batch.number}`).join(", ")}
                  </p>
                ) : null}
                {deploys.blockers.length > 0 ? (
                  <p className="mt-1 text-xs text-destructive">
                    Holding back every batch (no release flag):{" "}
                    {deploys.blockers.map((n) => `#${n}`).join(", ")}
                  </p>
                ) : null}
              </section>
              <section>
                <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                  Recent
                </h3>
                {list.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No deploys yet.</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {list.map((deploy) => {
                      const batch = deploys.batchOf(deploy);
                      return (
                        <li key={deploy.id}>
                          <button
                            type="button"
                            onClick={() => setPicked(deploy.id)}
                            aria-current={shown?.id === deploy.id}
                            className={cn(
                              "flex w-full cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left text-sm hover:border-ring/60",
                              shown?.id === deploy.id && "border-primary ring-1 ring-primary",
                            )}
                          >
                            <span className="font-medium">
                              Deploy #{deploy.number} · {STATUS_WORD[deploy.status]}
                              {batch ? ` · batch #${batch.number}` : ""}
                            </span>
                            <span className="truncate text-2xs text-muted-foreground">
                              {[
                                timeAgo(deployTime(deploy), props.now),
                                deploy.items.length > 0
                                  ? deploy.items.map((n) => `#${n}`).join(", ")
                                  : null,
                                batch?.summary ?? deploy.summary,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
            <div className="flex flex-col gap-4">
              {shown ? (
                <section>
                  <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                    Deploy #{shown.number} steps
                  </h3>
                  <ol className="flex flex-col gap-1.5 border-s-2 ps-3">
                    {shown.steps.map((step) => (
                      <li key={`${step.at}:${step.text}`} className="text-xs">
                        <span className="text-muted-foreground">
                          {new Date(step.at).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}{" "}
                          ·{" "}
                        </span>
                        <Linked text={step.text} />
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}
              <section>
                <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                  Machines
                </h3>
                {props.machines.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    The hub's updater hasn't answered.
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {props.machines.map((m) => (
                      <li
                        key={m.machine}
                        className="flex items-center gap-2 border-b py-1 text-xs last:border-b-0"
                      >
                        <span
                          aria-hidden
                          className={cn("size-2 rounded-full", MACHINE_DOT[m.tone])}
                        />
                        <span className="font-semibold">{m.machine}</span>
                        <span className="text-muted-foreground">{m.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
