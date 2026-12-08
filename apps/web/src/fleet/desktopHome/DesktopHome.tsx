import { useNavigate } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  ChevronDownIcon,
  CircleDotIcon,
  Columns3Icon,
  FolderGit2Icon,
  GaugeIcon,
  LayoutListIcon,
  ListChecksIcon,
  MenuIcon,
  MessagesSquareIcon,
  MicIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { readIssueListPreferences } from "~/components/issue/issueListPreferences";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "~/components/pullRequest/pullRequestListPreferences";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "~/state/environments";

import { MachinesAttentionDot, useMachines } from "../machines/MachineHealth";
import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import { refreshNeeds } from "../needs/needsData";
import { NeedSheet, needLabel } from "../phoneNow/NeedSheet";
import { AnswerRun } from "../phoneNow/PhoneAnswerPage";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import {
  needWhere,
  refreshPhoneNow,
  shortLinks,
  snoozeRow,
  snoozeTicket,
  type UrgentRow,
} from "../phoneNow/phoneNowData";
import { failToast, useOpenChat, WhereTag } from "../phoneNow/phoneParts";
import { isRed, useUrgentRows } from "../phoneNow/urgentRows";
import {
  agentChat,
  agentLine,
  agentLook,
  type HomeRepo,
  useHubHome,
  waitingFor,
} from "../phoneRepos/phoneReposData";
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { timeAgo } from "../workItems/workItems";
import { changeWorkItems } from "../workItems/workItemsStore";
import {
  agentsAtWork,
  forYouGroups,
  type HomeLayout,
  orderRepos,
  readHomeLayout,
  roleShort,
  saveHomeLayout,
} from "./desktopHomeData";
import { LOOK_DOT, RepoBadge, useOpenItem } from "./desktopParts";
import { SteerPanel } from "./SteerPanel";

const repoPath = (app: string) => `/fleet/project?app=${encodeURIComponent(app)}`;

const CHIP_TONE = {
  red: "bg-destructive/12 text-destructive",
  amber: "bg-warning/15 text-warning-foreground",
  purple: "bg-guest/15 text-guest-foreground",
} as const;

/** A key pressed while typing, or with a modifier: not a shortcut. */
const typingIn = (event: KeyboardEvent) =>
  event.metaKey ||
  event.ctrlKey ||
  event.altKey ||
  Boolean(
    (event.target as HTMLElement | null)?.closest?.(
      "input, textarea, select, [contenteditable=true]",
    ),
  );

/** A row's key, to find it again for J / K. */
const rowKey = (row: UrgentRow) =>
  row.kind === "need"
    ? `need:${row.need.id}`
    : row.kind === "asks"
      ? `asks:${row.chat.threadId}`
      : row.kind === "chat"
        ? `chat:${row.key}`
        : `hotfix:${row.ticket.id}`;

/**
 * Fleet fork (#11): the desktop home, built like the phone. For you, Repos busiest first, Agents
 * at work; a row opens the phone's sheet as a side panel, one Steer box steers several repos, and
 * the rest is behind ☰. Three columns or one, remembered per browser.
 */
export function DesktopHome() {
  const { data, urgent: rows, chats } = useUrgentRows();
  const home = useHubHome();
  const machines = useMachines();
  const now = new Date(useNowMinute());
  const nowMs = now.getTime();
  const [layout, setLayout] = useState<HomeLayout>(readHomeLayout);
  const [open, setOpen] = useState<UrgentRow | null>(null);
  const [steer, setSteer] = useState<{ app: string | null; text: string } | null>(null);
  const [newTicket, setNewTicket] = useState(false);

  const groups = forYouGroups(rows);
  const ordered = [...groups.urgent, ...groups.answers];
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");

  const switchLayout = (next: HomeLayout) => {
    setLayout(next);
    saveHomeLayout(next);
  };

  // J / K step through the For-you rows, opening each in the side panel.
  const step = useEffectEvent((by: number) => {
    if (ordered.length === 0) return;
    const at = open ? ordered.findIndex((row) => rowKey(row) === rowKey(open)) : -1;
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, at + by))];
    if (next) setOpen(next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window key listener for J / K, removed on unmount
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typingIn(event)) return;
      if (event.key === "j" || event.key === "J") step(1);
      else if (event.key === "k" || event.key === "K") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const forYou = (
    <ForYou groups={groups} layout={layout} now={now} toTest={data.toTest} onOpen={setOpen} />
  );
  const repos = (
    <ReposColumn
      repos={home.repos}
      layout={layout}
      nowMs={nowMs}
      onSteer={(app) => setSteer({ app, text: "" })}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/30">
      <TopBar
        machines={machines.length}
        working={working.length}
        layout={layout}
        onLayout={switchLayout}
        onSteer={(text) => setSteer({ app: null, text })}
        onNewTicket={() => setNewTicket(true)}
        apps={home.repos.map((repo) => repo.app)}
      />
      {layout === "columns" ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(20rem,24rem)_minmax(0,1fr)] xl:grid-cols-[minmax(20rem,24rem)_minmax(0,1fr)_17rem]">
          <div className="min-h-0 overflow-y-auto border-e bg-background p-4">{forYou}</div>
          <div className="min-h-0 overflow-y-auto p-4">{repos}</div>
          <div className="hidden min-h-0 overflow-y-auto border-s bg-background p-4 xl:block">
            <AgentsAtWork repos={home.repos} nowMs={nowMs} now={now} />
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-gutter-both">
          <div className="mx-auto flex max-w-[62.5rem] flex-col gap-6">
            {forYou}
            {repos}
          </div>
        </div>
      )}

      <NeedSheet
        row={open}
        now={now}
        side="right"
        onClose={() => setOpen(null)}
        body={
          open?.kind === "asks" ? (
            <AnswerRun
              key={open.chat.threadId}
              title={open.chat.chat ?? open.chat.app ?? "A chat"}
              asks={open.chat.asks}
              onBack={null}
              desktop
              end={
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Close"
                  onClick={() => setOpen(null)}
                >
                  <XIcon />
                </Button>
              }
              onDone={() => {
                const at = ordered.findIndex((row) => rowKey(row) === rowKey(open));
                setOpen(ordered[at + 1] ?? null);
              }}
            />
          ) : undefined
        }
      />
      <SteerPanel
        target={steer}
        apps={home.repos.map((repo) => repo.app)}
        onClose={() => setSteer(null)}
      />
      {newTicket ? <PhoneNewTicket panel onClose={() => setNewTicket(false)} /> : null}
    </div>
  );
}

function TopBar(props: {
  readonly machines: number;
  readonly working: number;
  readonly layout: HomeLayout;
  readonly onLayout: (layout: HomeLayout) => void;
  readonly onSteer: (text: string) => void;
  readonly onNewTicket: () => void;
  readonly apps: ReadonlyArray<string>;
}) {
  const [text, setText] = useState("");
  const steerBox = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window key listener: "/" jumps to the Steer box, removed on unmount
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || typingIn(event)) return;
      event.preventDefault();
      steerBox.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <WorkspacePageHeader electron={isElectron} className="border-b bg-background">
      <div className="flex min-w-0 shrink-0 flex-col">
        <h1 className="text-base leading-tight font-semibold">Home</h1>
        <span className="text-xs text-muted-foreground">
          {props.machines} machine{props.machines === 1 ? "" : "s"} · {props.working} chat
          {props.working === 1 ? "" : "s"} working
        </span>
      </div>
      <form
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border bg-muted/40 ps-3 pe-1 focus-within:border-ring"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSteer(text.trim());
          setText("");
        }}
      >
        <MicIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={steerBox}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="Steer anything"
          placeholder={`Steer anything: "Precon: vendor history next, park drawing compare"`}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden rounded border px-1.5 text-2xs text-muted-foreground md:inline">
          /
        </kbd>
        <Button type="submit" size="sm" variant="ghost">
          Steer
        </Button>
      </form>
      <Button size="sm" onClick={props.onNewTicket}>
        <PlusIcon /> New ticket
      </Button>
      <div
        role="radiogroup"
        aria-label="Home layout"
        className="flex shrink-0 rounded-md border p-0.5"
      >
        {(
          [
            { id: "columns", label: "Three columns", icon: <Columns3Icon className="size-4" /> },
            { id: "single", label: "One column", icon: <LayoutListIcon className="size-4" /> },
          ] as const
        ).map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={props.layout === option.id}
            aria-label={option.label}
            onClick={() => props.onLayout(option.id)}
            className={cn(
              "flex size-7 cursor-pointer items-center justify-center rounded text-muted-foreground",
              props.layout === option.id && "bg-muted text-foreground",
            )}
          >
            {option.icon}
          </button>
        ))}
      </div>
      <HomeMenu apps={props.apps} />
    </WorkspacePageHeader>
  );
}

/** ☰: the pages visited now and then; a dot when a machine needs attention. */
function HomeMenu(props: { readonly apps: ReadonlyArray<string> }) {
  const navigate = useNavigate();
  const pullRequests = usePullRequestsSupported();
  const issues = useIssuesSupported();
  const { setView } = useFleetSidebarView();
  const hub = (page: string, search: Record<string, string> = {}) =>
    void navigate({ to: "/hub/$page", params: { page }, search });
  const openRepo = (app: string) => hub("repos", { path: repoPath(app) });
  const items: ReadonlyArray<{ label: string; icon: ReactNode; open: () => void } | "-"> = [
    {
      label: "Machines",
      icon: (
        <span className="relative">
          <ServerIcon />
          <MachinesAttentionDot className="absolute -end-1 -top-1" />
        </span>
      ),
      open: () => hub("machines"),
    },
    { label: "Scheduled tasks", icon: <CalendarClockIcon />, open: () => hub("scheduled") },
    { label: "Usage", icon: <GaugeIcon />, open: () => void navigate({ to: "/usage" }) },
    "-",
    {
      label: "All chats",
      icon: <MessagesSquareIcon />,
      open: () => setView("all"),
    },
    {
      label: "Work Items by chat",
      icon: <ListChecksIcon />,
      open: () => hub("overview", { view: "classic" }),
    },
    ...(pullRequests
      ? [
          {
            label: "Pull requests",
            icon: <PullRequestGlyph.pullRequest />,
            open: () =>
              void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
          },
        ]
      : []),
    ...(issues
      ? [
          {
            label: "Issues",
            icon: <CircleDotIcon />,
            open: () => void navigate({ to: "/issues", search: readIssueListPreferences() }),
          },
        ]
      : []),
    "-",
    { label: "Settings", icon: <SettingsIcon />, open: () => void navigate({ to: "/settings" }) },
  ];
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label="Menu"
            className="relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          />
        }
      >
        <MenuIcon className="size-5" />
        <MachinesAttentionDot className="absolute end-1 top-1" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuSub>
          <MenuSubTrigger>
            <FolderGit2Icon />
            Repos
          </MenuSubTrigger>
          <MenuSubPopup>
            {props.apps.map((app) => (
              <MenuItem key={app} onClick={() => openRepo(app)}>
                {app}
              </MenuItem>
            ))}
            {props.apps.length > 0 ? <MenuSeparator /> : null}
            <MenuItem onClick={() => hub("repos")}>All repos (the hub's list)</MenuItem>
          </MenuSubPopup>
        </MenuSub>
        {items.map((item, index) =>
          item === "-" ? (
            // oxlint-disable-next-line react/no-array-index-key -- separators are fixed in this list
            <MenuSeparator key={`sep-${index}`} />
          ) : (
            <MenuItem key={item.label} onClick={item.open}>
              {item.icon}
              {item.label}
            </MenuItem>
          ),
        )}
      </MenuPopup>
    </Menu>
  );
}

function GroupTitle(props: {
  readonly title: string;
  readonly count: number;
  readonly tone: "red" | "purple" | "muted";
  readonly end?: ReactNode;
}) {
  return (
    <h3 className="mb-1.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
      {props.title}
      <span
        className={cn(
          "rounded-full px-1.5 text-2xs leading-4 normal-case",
          props.tone === "red" && "bg-destructive text-white",
          props.tone === "purple" && "bg-guest text-white",
          props.tone === "muted" && "bg-muted text-muted-foreground",
        )}
      >
        {props.count}
      </span>
      {props.end ? <span className="ms-auto normal-case">{props.end}</span> : null}
    </h3>
  );
}

function ForYou(props: {
  readonly groups: ReturnType<typeof forYouGroups>;
  readonly layout: HomeLayout;
  readonly now: Date;
  readonly toTest: ReturnType<typeof useUrgentRows>["data"]["toTest"];
  readonly onOpen: (row: UrgentRow) => void;
}) {
  const { groups, now } = props;
  const openItem = useOpenItem();
  const total = groups.urgent.length + groups.answers.length + props.toTest.length;
  const openTest = (row: (typeof props.toTest)[number]) => openItem(row, row.item.number);

  const urgentList = (
    <div>
      <GroupTitle title="Urgent" count={groups.urgent.length} tone="red" />
      {groups.urgent.length === 0 ? (
        <Empty>Nothing urgent.</Empty>
      ) : (
        <ul className="flex flex-col gap-2">
          {groups.urgent.map((row) => (
            <li key={rowKey(row)}>
              <UrgentCard row={row} now={now} onOpen={() => props.onOpen(row)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  const answersList = (
    <div>
      <GroupTitle title="Answers" count={groups.answers.length} tone="purple" />
      {groups.answers.length === 0 ? (
        <Empty>No questions waiting.</Empty>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {groups.answers.map((row) => (
            <li key={rowKey(row)}>
              <AnswerCard row={row} now={now} onOpen={() => props.onOpen(row)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  const testList =
    props.toTest.length > 0 ? (
      <div>
        <GroupTitle
          title="Ready to test"
          count={props.toTest.length}
          tone="muted"
          end={<WhereTag where="computer" short />}
        />
        <ul className="flex flex-col gap-1.5">
          {props.toTest.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => openTest(row)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-card px-2.5 py-2 text-left hover:bg-muted/60"
              >
                <RepoBadge app={row.app ?? "?"} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    #{row.item.number} {row.item.title}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {row.chat ?? row.app} · {row.toTest} check{row.toTest === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">Open sheet ›</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex items-baseline gap-2 text-sm font-semibold">
        For you
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{total}</span>
        <span className="ms-auto text-xs font-normal text-muted-foreground">
          oldest first in each group
        </span>
      </h2>
      {props.layout === "single" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {urgentList}
          <div className="flex flex-col gap-4">
            {answersList}
            {testList}
          </div>
        </div>
      ) : (
        <>
          {urgentList}
          {answersList}
          {testList}
        </>
      )}
      <EverythingElse now={now} />
    </section>
  );
}

/**
 * #11 pass 2: Everything else at the foot of For you. Snoozed and Finished, not opened, each a
 * real list when opened: a snoozed row comes back with Un-snooze, a finished chat opens.
 */
function EverythingElse(props: { readonly now: Date }) {
  const { data, snoozedRows, nowEntries, byKey } = useUrgentRows();
  const openChat = useOpenChat();
  const [open, setOpen] = useState<"snoozed" | "finished" | null>(null);
  const snoozedTickets = data.snoozedTickets ?? [];
  const finished = nowEntries.flatMap((entry) =>
    entry.kind === "chat" && entry.reason === "finished" ? [entry] : [],
  );
  const snoozedCount = data.snoozedNeeds.length + snoozedTickets.length + snoozedRows.length;
  if (snoozedCount + finished.length === 0) return null;

  const afterUnsnooze = (change: Promise<unknown>) =>
    void change
      .then(() => Promise.all([refreshPhoneNow(), refreshNeeds()]))
      .then(() => toastManager.add({ type: "success", title: "Back in For you" }))
      .catch(failToast);
  const backAt = (until: string) =>
    `Back ${new Date(until).toLocaleString(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    })}`;
  const toggle = (which: "snoozed" | "finished") => setOpen(open === which ? null : which);

  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Everything else
      </h3>
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: "snoozed", label: `Snoozed ${snoozedCount}`, count: snoozedCount },
            {
              id: "finished",
              label: `Finished, not opened ${finished.length}`,
              count: finished.length,
            },
          ] as const
        ).map((entry) =>
          entry.count > 0 ? (
            <button
              key={entry.id}
              type="button"
              aria-expanded={open === entry.id}
              onClick={() => toggle(entry.id)}
              className={cn(
                "flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs hover:bg-muted/60",
                open === entry.id ? "bg-muted text-foreground" : "text-muted-foreground",
              )}
            >
              {entry.label}
              <ChevronDownIcon
                className={cn("size-3 transition-transform", open === entry.id && "rotate-180")}
              />
            </button>
          ) : null,
        )}
      </div>
      {open === "snoozed" ? (
        <ul className="flex flex-col rounded-lg border bg-card px-2.5">
          {data.snoozedNeeds.map((need) => (
            <ElseRow
              key={need.id}
              title={need.item.title}
              detail={[need.app, backAt(need.until)].filter(Boolean).join(" · ")}
              action="Un-snooze"
              onClick={() =>
                afterUnsnooze(
                  changeWorkItems(need.threadId, {
                    op: "snooze",
                    item: need.item.id,
                    until: new Date().toISOString(),
                  }),
                )
              }
            />
          ))}
          {snoozedTickets.map((ticket) => (
            <ElseRow
              key={`t:${ticket.id}`}
              title={`Hot fix · ${ticket.title}`}
              detail={[ticket.app, backAt(ticket.until)].filter(Boolean).join(" · ")}
              action="Un-snooze"
              onClick={() => afterUnsnooze(snoozeTicket(ticket, null))}
            />
          ))}
          {snoozedRows.map((snooze) => (
            <ElseRow
              key={snooze.key}
              title={snooze.title}
              detail={[snooze.detail, backAt(snooze.until)].filter(Boolean).join(" · ")}
              action="Un-snooze"
              onClick={() =>
                afterUnsnooze(
                  snoozeRow({
                    key: snooze.key,
                    until: null,
                    rowAt: snooze.rowAt,
                    title: snooze.title,
                    detail: snooze.detail,
                  }),
                )
              }
            />
          ))}
        </ul>
      ) : null}
      {open === "finished" ? (
        <ul className="flex flex-col rounded-lg border bg-card px-2.5">
          {finished.map((entry) => (
            <ElseRow
              key={entry.chat.key}
              title={byKey.get(entry.chat.key)?.title ?? "A chat"}
              detail={[entry.app, timeAgo(entry.chat.at, props.now)].filter(Boolean).join(" · ")}
              action="Open ›"
              onClick={() => openChat(entry.chat.threadId, entry.chat.environmentId)}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ElseRow(props: {
  readonly title: string;
  readonly detail: string;
  readonly action: string;
  readonly onClick: () => void;
}) {
  return (
    <li className="flex items-center gap-2 border-b py-1.5 last:border-b-0">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{props.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{props.detail}</span>
      </span>
      <Button size="xs" variant="outline" onClick={props.onClick}>
        {props.action}
      </Button>
    </li>
  );
}

function Empty(props: { readonly children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
      {props.children}
    </p>
  );
}

/** An Urgent row: what it is, where you can act, and its choices right on the card. */
function UrgentCard(props: {
  readonly row: UrgentRow;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const { row, now } = props;
  const [busy, setBusy] = useState(false);
  const red = isRed(row);
  const view =
    row.kind === "need"
      ? {
          label: needLabel(row.need),
          context: [
            row.need.chat ?? row.need.app,
            row.need.item ? `#${row.need.item.number}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
          where: needWhere(row.need),
          title: row.need.item?.title ?? shortLinks(row.need.text),
          text: row.need.item ? shortLinks(row.need.text) : null,
          settled: row.need.maybeSettled === true,
        }
      : row.kind === "hotfix"
        ? {
            label: "Hot fix",
            context: [row.ticket.app, row.ticket.who].filter(Boolean).join(" · "),
            where: "phone" as const,
            title: row.ticket.title,
            text: row.ticket.waitingFor
              ? shortLinks(row.ticket.waitingFor)
              : row.ticket.state === "working"
                ? "Its agent is on it"
                : "Open, no agent on it yet",
            settled: false,
          }
        : null;
  if (!view) return null;
  // Choices answer the item's block right from the card; anything else opens the panel.
  const need = row.kind === "need" ? row.need : null;
  const choices = need?.item && need.deploy === undefined ? need.options : [];
  const choose = (option: string) => {
    if (!need?.item) return;
    setBusy(true);
    void changeWorkItems(need.threadId, {
      op: "block-answer",
      item: need.item.id,
      answer: option,
    })
      .then(() => Promise.all([refreshPhoneNow(), refreshNeeds()]))
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-lg border border-l-4 bg-card px-3 py-2",
        red ? "border-l-destructive" : "border-l-warning",
      )}
    >
      <button
        type="button"
        onClick={props.onOpen}
        className="flex cursor-pointer flex-col gap-1 text-left"
      >
        <span className="flex w-full items-center gap-1.5 text-xs">
          <span
            className={cn(
              "shrink-0 font-semibold whitespace-nowrap",
              red ? "text-destructive" : "text-warning-foreground",
            )}
          >
            {view.label}
          </span>
          <span className="min-w-0 truncate text-muted-foreground">{view.context}</span>
          {view.settled ? <MaybeSettledTag /> : null}
          <span className="ms-auto">
            <WhereTag where={view.where} />
          </span>
        </span>
        <span className="line-clamp-1 text-sm font-semibold">{view.title}</span>
        {view.text ? (
          <span className="line-clamp-2 text-xs text-muted-foreground">{view.text}</span>
        ) : null}
      </button>
      <span className="flex flex-wrap items-center gap-1.5">
        {choices.slice(0, 3).map((option) => (
          <Button
            key={option}
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => choose(option)}
          >
            {option}
          </Button>
        ))}
        <span className="ms-auto flex items-center gap-2 text-xs text-muted-foreground">
          {timeAgo(row.at, now)}
          <button
            type="button"
            onClick={props.onOpen}
            className="cursor-pointer font-medium text-foreground hover:underline"
          >
            Open ›
          </button>
        </span>
      </span>
    </div>
  );
}

/** An Answers row: a chat's questions, a chat waiting on an approval, or a raised question. */
function AnswerCard(props: {
  readonly row: UrgentRow;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const { row, now } = props;
  const view =
    row.kind === "asks"
      ? {
          title: `${row.chat.asks.length} question${row.chat.asks.length === 1 ? "" : "s"} · ${row.chat.chat ?? row.chat.app ?? "A chat"}`,
          detail: `Waiting on you · ${timeAgo(row.at, now)}`,
          settled: row.chat.asks.some((ask) => ask.maybeSettled),
        }
      : row.kind === "chat"
        ? {
            title: `${row.reason === "approval" ? "1 approval" : "1 question"} · ${row.app ?? row.title}`,
            detail: row.title,
            settled: false,
          }
        : row.kind === "need"
          ? {
              title: `Question · ${row.need.chat ?? row.need.app ?? "A chat"}`,
              detail: shortLinks(row.need.text),
              settled: row.need.maybeSettled === true,
            }
          : null;
  if (!view) return null;
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-l-4 border-l-guest bg-card px-2.5 py-2 text-left hover:bg-muted/60"
    >
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-guest text-xs font-bold text-white">
        ?
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{view.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{view.detail}</span>
        {view.settled ? <MaybeSettledTag /> : null}
      </span>
      <span className="shrink-0 text-xs font-medium">Answer ›</span>
    </button>
  );
}

function ReposColumn(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly layout: HomeLayout;
  readonly nowMs: number;
  readonly onSteer: (app: string) => void;
}) {
  const phone = useUrgentRows().data;
  const [showQuiet, setShowQuiet] = useState(false);
  const waiting = new Map(props.repos.map((repo) => [repo.app, waitingFor(repo.app, phone, repo)]));
  const empty = { chips: [], total: 0, red: 0 };
  const { busy, quiet } = orderRepos(
    props.repos,
    (repo) => waiting.get(repo.app) ?? empty,
    props.nowMs,
  );
  const shown = showQuiet ? [...busy, ...quiet] : busy;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="flex items-baseline gap-2 text-sm font-semibold">
        Repos
        <span className="text-xs font-normal text-muted-foreground">
          busiest first ·{" "}
          {props.layout === "single"
            ? "agents shown inside each card"
            : `${busy.length} of ${props.repos.length}`}
        </span>
      </h2>
      {props.repos.length === 0 ? (
        <Empty>Loading the repos…</Empty>
      ) : (
        <ul
          className={cn(
            "grid gap-3",
            props.layout === "single" ? "md:grid-cols-2" : "2xl:grid-cols-2",
          )}
        >
          {shown.map((repo) => (
            <li key={repo.app}>
              <RepoCard
                repo={repo}
                chips={(waiting.get(repo.app) ?? empty).chips}
                nowMs={props.nowMs}
                onSteer={() => props.onSteer(repo.app)}
              />
            </li>
          ))}
        </ul>
      )}
      {quiet.length > 0 ? (
        <button
          type="button"
          onClick={() => setShowQuiet(!showQuiet)}
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted/60"
        >
          <span className="min-w-0 flex-1 truncate">
            Quiet: {quiet.map((repo) => repo.app).join(" · ")}
            {props.layout === "columns" ? ": nothing waiting, no agent working" : ""}
          </span>
          <span className="shrink-0 font-medium text-foreground">
            {showQuiet ? "Hide" : "Show"}
          </span>
        </button>
      ) : null}
    </section>
  );
}

function RepoCard(props: {
  readonly repo: HomeRepo;
  readonly chips: ReturnType<typeof waitingFor>["chips"];
  readonly nowMs: number;
  readonly onSteer: () => void;
}) {
  const { repo } = props;
  const navigate = useNavigate();
  const openChat = useOpenChat();
  const openRepo = () =>
    void navigate({
      to: "/hub/$page",
      params: { page: "repos" },
      search: { path: repoPath(repo.app) },
    });
  const machine = repo.roster
    .flatMap((agent) => agent.chats.map((chat) => chat.machine))
    .find((name) => Boolean(name));
  return (
    <div
      className="flex cursor-pointer flex-col gap-2 rounded-xl border bg-card p-3 hover:border-ring/50"
      onClick={openRepo}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget) openRepo();
      }}
      role="link"
      tabIndex={0}
      aria-label={`Open ${repo.app}`}
    >
      <div className="flex items-center gap-2">
        <RepoBadge app={repo.app} large />
        <span className="min-w-0 flex-1 truncate font-semibold">
          {repo.app}
          {machine ? (
            <span className="ms-1.5 text-xs font-normal text-muted-foreground">· {machine}</span>
          ) : null}
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={(event) => {
            event.stopPropagation();
            props.onSteer();
          }}
        >
          <MicIcon /> Steer
        </Button>
      </div>
      {repo.now ? (
        <p className="line-clamp-1 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Now:</span> {repo.now}
        </p>
      ) : null}
      {props.chips.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {props.chips.map((chip) => (
            <span
              key={chip.label}
              className={cn(
                "rounded-full px-1.5 text-2xs leading-5 font-semibold",
                CHIP_TONE[chip.tone],
              )}
            >
              {chip.label}
            </span>
          ))}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">Nothing waiting on you</span>
      )}
      {repo.roster.length > 0 ? (
        <div className="grid grid-cols-3 gap-1.5">
          {repo.roster.map((agent) => {
            const look = agentLook(agent, props.nowMs);
            const chat = agentChat(agent, props.nowMs);
            return (
              <button
                key={agent.role}
                type="button"
                aria-label={`${roleShort(agent.role)}: ${chat ? "open this agent's chat" : `open ${repo.app}`}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (chat) openChat(chat.threadId, chat.environmentId ?? null);
                  else openRepo();
                }}
                className={cn(
                  "flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg border bg-background px-2 py-1.5 text-left hover:bg-muted/60",
                  look === "waiting" && "border-warning/60",
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", LOOK_DOT[look])}
                  />
                  {roleShort(agent.role)}
                </span>
                <span
                  className={cn(
                    "truncate text-2xs text-muted-foreground",
                    look === "waiting" && "text-warning-foreground",
                  )}
                >
                  {agentLine(agent, props.nowMs)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Who's on what, muted: nothing here needs Rigo. A row opens the agent's chat. */
function AgentsAtWork(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly now: Date;
}) {
  const openChat = useOpenChat();
  const groups = agentsAtWork(props.repos, props.nowMs);
  const count = groups.reduce((sum, group) => sum + group.agents.length, 0);
  return (
    <section className="flex flex-col gap-3 text-muted-foreground">
      <div>
        <h2 className="flex items-baseline gap-2 text-sm font-semibold text-foreground">
          Agents at work
          <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">
            {count}
          </span>
        </h2>
        <p className="text-xs">Who's on what. Nothing here needs you; click to open the chat.</p>
      </div>
      {groups.length === 0 ? <p className="text-xs">No agent is working right now.</p> : null}
      {groups.map((group) => (
        <div key={group.app}>
          <h3 className="mb-1 text-xs font-semibold tracking-wide uppercase">{group.app}</h3>
          <ul className="flex flex-col">
            {group.agents.map((agent) => (
              <li key={agent.threadId}>
                <button
                  type="button"
                  onClick={() => openChat(agent.threadId, agent.environmentId)}
                  className="flex w-full cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-muted"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1.5 size-1.5 shrink-0 rounded-full",
                      agent.waiting ? "bg-warning" : "bg-info",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-foreground/80">
                      {roleShort(agent.role)} · {agent.on}
                    </span>
                    <span className="block truncate text-2xs">
                      {[
                        agent.machine,
                        agent.waiting
                          ? "waiting on you"
                          : agent.seenAt
                            ? timeAgo(agent.seenAt, props.now)
                            : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
