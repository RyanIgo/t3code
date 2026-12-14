import { useLocation, useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, MicIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";

import type { FleetHubSearch } from "../FleetHubPage";
import { useMachines } from "../machines/MachineHealth";
import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import {
  answerNeed,
  NEED_TYPE_LABEL,
  type NeedType,
  needSourceText,
  refreshNeeds,
  snooze,
} from "../needs/needsData";
import { NeedTypeBadge, NeedWhyRec } from "../needs/NeedTypeBadge";
import { type TypeGroup } from "../needs/needTypes";
import { ReviewQueue } from "../reviewQueue/ReviewQueue";
import { NeedsGroupsLine, useNeedsYouCount } from "../needs/needsCount";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { NeedSheetContent } from "../phoneNow/NeedSheet";
import { AnswerRun } from "../phoneNow/PhoneAnswerPage";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { InlinePanelProvider } from "../phoneNow/panelTitle";
import {
  onMachine,
  shortLinks,
  ticketNext,
  type UrgentRow,
  urgentRowLink,
  askChatSource,
} from "../phoneNow/phoneNowData";
import {
  AtComputerProvider,
  failToast,
  useChatOf,
  useMachineOf,
  useOpenChat,
} from "../phoneNow/phoneParts";
import { isRed, useUrgentRows } from "../phoneNow/urgentRows";
import { urgentRowType } from "../rowTypes/rowTypes";
import { TypeBadge, TypeChip } from "../rowTypes/TypeChip";
import {
  agentChat,
  agentLine,
  agentLook,
  type HomeRepo,
  useHubHome,
  waitingFor,
} from "../phoneRepos/phoneReposData";
import { timeAgo } from "../workItems/workItems";
import {
  agentsAtWork,
  type HomeOpen,
  homeOpenKey,
  homeOpenSearch,
  homeWalk,
  nextAfter,
  orderRepos,
  parseHomeOpen,
  roleShort,
  isAnswerRow,
  rowKey,
  stepKey,
  testKey,
} from "./desktopHomeData";
import { DesktopRepoPage } from "./DesktopRepoPage";
import { HomeItems } from "./ChatItemsPane";
import { LOOK_DOT, PaneHeader, RepoBadge } from "./desktopParts";
import { FOR_YOU_LIST_ID } from "./homeSidebar";
import { Tip, TipButton } from "../TipButton";
import { SteerInline } from "./SteerPanel";
import { useRepoLinks } from "../useRepoLinks";
import { columnSearch, historyFor } from "../navRules";
import { SteerPanel } from "./SteerPanel";
import { useSidebar } from "~/components/ui/sidebar";
import { linkClick } from "../fleetLinks";
import { useItemsHome } from "../home/itemsHomeData";
import { useRepoItemsLinks } from "../repoItems/useRepoItemsLinks";
import { useSteerOff } from "./steerOff";
import { useReleaseFlag } from "../releaseFlags";
import { useFleetChats } from "../sidebar/FleetSidebar";
import {
  AgentsWorkingMeter,
  NeedIconRows,
  type PinnedChatInfo,
  PinnedList,
  ReviewLines,
  SIDEBAR_VIEWS_FLAG,
  SidebarViewSwitch,
  useSidebarView,
} from "../sidebar/SidebarViews";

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
      "input, textarea, select, [contenteditable=true], [role=dialog]",
    ),
  );

/** For you in walk order (J / K and the column), and how a pick lands in the home's address. */
export function useHomeWalk(search: FleetHubSearch) {
  const { data: read, urgent: rows, chats } = useUrgentRows();
  // Test cards wait in the review queue (For your review), not in Needs you.
  const data = { ...read, toTest: [] };
  const navigate = useNavigate();
  const links = useRepoLinks();
  const chatOf = useChatOf();
  const open = parseHomeOpen(search);
  const openKey = homeOpenKey(open);
  const { groups, listed, testsInOrder, keys, total } = homeWalk(
    rows,
    data.toTest,
    data.typeOrder ? { order: data.typeOrder, firstRoles: data.firstRoles ?? [] } : null,
  );
  const show = (next: HomeOpen | null, replace = false) => {
    // #95: a repo opens at its own address, /repos/<name>.
    if (next?.kind === "repo") return links.open(next.app, null, replace);
    void navigate({
      to: "/hub/$page",
      params: { page: "overview" },
      search: homeOpenSearch(next),
      replace,
    });
  };
  const openByKey = (key: string | null, replace = false) => {
    if (key === null) return show(null, replace);
    show({ kind: "row", key }, replace);
  };
  return {
    data,
    chats,
    chatOf,
    open,
    openKey,
    groups,
    listed,
    testsInOrder,
    keys,
    total,
    show,
    openByKey,
  };
}

/**
 * Fleet fork (#11 pass 3): the desktop home. For you, Repos and Agents at work are the left panel
 * (FleetHomeColumn, #59 on every page); the pick opens here and lives in the address.
 */
export function DesktopHome(props: { readonly search: FleetHubSearch }) {
  const walk = useHomeWalk(props.search);
  const { data, chats, chatOf, open, openKey, groups, listed, testsInOrder, keys, show } = walk;
  const home = useHubHome();
  const machines = useMachines();
  const now = new Date(useNowMinute());
  const nowMs = now.getTime();
  // What was typed in the summary's Steer box; the address only says Steer is open.
  const [steerText, setSteerText] = useState("");
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  const apps = home.repos.map((repo) => repo.app);
  const openByKey = walk.openByKey;
  // Once a row is dealt with, the next one opens (the summary after the last).
  const onDone = (key: string) => openByKey(nextAfter(keys, key), true);
  // For you lives in the left panel; with the panel closed the home draws it itself.
  const { open: sidebarOpen } = useSidebar();
  const columnInPage = !sidebarOpen;
  const steerOff = useSteerOff();

  // J / K step through For you; "/" goes to Steer. J / K replace the address so Back leaves the
  // home's walk-through in one step.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (typingIn(event)) return;
    if (event.key === "j" || event.key === "J") openByKey(stepKey(keys, openKey, 1), true);
    else if (event.key === "k" || event.key === "K") openByKey(stepKey(keys, openKey, -1), true);
    else if (event.key === "/" && !steerOff) {
      event.preventDefault();
      if (open === null) document.getElementById(STEER_BOX_ID)?.focus();
      else show({ kind: "steer", app: null });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window key listener for J / K and "/", removed on unmount
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // #15: a repo has the whole page; its Home crumb returns here.
  if (open?.kind === "repo")
    return (
      <AtComputerProvider>
        <div className="flex min-h-0 flex-1 flex-col bg-muted/30">
          <DesktopRepoPage
            key={open.app}
            app={open.app}
            onOpenRepo={(app) => show({ kind: "repo", app })}
          />
        </div>
      </AtComputerProvider>
    );

  const rightPane = (
    <RightPane
      open={open}
      repos={home.repos}
      nowMs={nowMs}
      rows={listed}
      toTestCount={data.toTest.length}
      groups={groups}
      now={now}
      apps={apps}
      machines={machines.length}
      working={working.length}
      workingThreads={working.map((chat) => chat.threadId)}
      chatTitle={(threadId) => chatOf(threadId)?.title ?? null}
      steerText={steerText}
      onSteer={
        steerOff
          ? null
          : (text) => {
              setSteerText(text);
              show({ kind: "steer", app: null });
            }
      }
      onShow={show}
      onFirst={(key) => openByKey(key)}
      firstTest={
        testsInOrder[0] ? testKey(testsInOrder[0].threadId, testsInOrder[0].item.number) : null
      }
      onDone={onDone}
    />
  );
  return (
    <AtComputerProvider>
      <main
        className={cn(
          "flex min-h-0 min-w-0 flex-1 bg-muted/30",
          columnInPage ? "flex-row" : "flex-col",
        )}
      >
        {columnInPage ? (
          <div className="flex w-80 shrink-0 flex-col border-e bg-background pt-(--workspace-topbar-height)">
            <FleetHomeColumn />
          </div>
        ) : null}
        {columnInPage ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{rightPane}</div>
        ) : (
          rightPane
        )}
      </main>
    </AtComputerProvider>
  );
}

/**
 * #59: the home's left column, the left panel on every page on a computer: Home with Steer and
 * New ticket, For you, Repos and Agents at work. A pick opens on the home.
 */
export function FleetHomeColumn() {
  const search = useLocation({
    select: (location) => columnSearch(location.pathname, location.search as FleetHubSearch),
  });
  const { chats, groups, openKey, show, openByKey } = useHomeWalk(search);
  // Steer and New ticket open beside the page you are on, not on the home.
  const [steer, setSteer] = useState<{ app: string | null; text: string } | null>(null);
  const [filing, setFiling] = useState(false);
  const home = useHubHome();
  const machines = useMachines();
  const now = new Date(useNowMinute());
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  const steerOff = useSteerOff();
  const viewsOn = useReleaseFlag(SIDEBAR_VIEWS_FLAG);
  if (viewsOn)
    return (
      <AtComputerProvider>
        <LeftHeader
          machines={machines.length}
          working={working.length}
          onSteer={steerOff ? null : () => setSteer({ app: null, text: "" })}
          onNewTicket={() => setFiling(true)}
        />
        <ColumnViews
          groups={groups}
          now={now}
          openKey={openKey}
          onOpen={(key) => openByKey(key)}
          onShowRepo={(app) => show({ kind: "repo", app })}
        />
        <SteerPanel
          target={steer}
          apps={home.repos.map((repo) => repo.app)}
          onClose={() => setSteer(null)}
        />
        {filing ? <PhoneNewTicket panel onClose={() => setFiling(false)} /> : null}
      </AtComputerProvider>
    );
  return (
    <AtComputerProvider>
      <LeftHeader
        machines={machines.length}
        working={working.length}
        onSteer={steerOff ? null : () => setSteer({ app: null, text: "" })}
        onNewTicket={() => setFiling(true)}
      />
      <div
        id={FOR_YOU_LIST_ID}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-3 scrollbar-gutter-both"
      >
        <ForYou groups={groups} now={now} openKey={openKey} onOpen={(key) => openByKey(key)} />
        <ReviewQueue />
        <ReposList
          repos={home.repos}
          nowMs={now.getTime()}
          onOpen={(app) => show({ kind: "repo", app })}
        />
        <AgentsAtWork repos={home.repos} nowMs={now.getTime()} now={now} />
      </div>
      <SteerPanel
        target={steer}
        apps={home.repos.map((repo) => repo.app)}
        onClose={() => setSteer(null)}
      />
      {filing ? <PhoneNewTicket panel onClose={() => setFiling(false)} /> : null}
    </AtComputerProvider>
  );
}

const NO_QUIET: ReadonlySet<string> = new Set();

/** The column behind its flag: one switch, Me | Pinned | Repos, remembered. */
function ColumnViews(props: {
  readonly groups: ReturnType<typeof homeWalk>["groups"];
  readonly now: Date;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
  readonly onShowRepo: (app: string) => void;
}) {
  const { groups, now } = props;
  const [view, setView] = useSidebarView();
  const home = useHubHome();
  const openChat = useOpenChat();
  const { chats, byKey } = useFleetChats(NO_QUIET);
  const rows = (
    groups.typed
      ? groups.typed.flatMap((group) => group.rows)
      : [...groups.urgent, ...groups.answers]
  ).map((row) => ({ key: rowKey(row), row }));
  const agents = agentsAtWork(home.repos, now.getTime()).reduce(
    (sum, group) => sum + group.agents.length,
    0,
  );
  const pinned = new Map<string, PinnedChatInfo>();
  for (const chat of chats) {
    const thread = byKey.get(chat.key);
    if (thread) pinned.set(chat.key, { thread, status: chat.status, unread: chat.unread });
  }
  return (
    <>
      <SidebarViewSwitch
        view={view}
        onChange={setView}
        needsCount={rows.length}
        className="mx-3 mt-2"
      />
      <div
        id={FOR_YOU_LIST_ID}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 scrollbar-gutter-both"
      >
        {view === "needs" ? (
          <>
            <section className="flex flex-col gap-0.5">
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Needs you · {rows.length}
              </h3>
              <NeedIconRows rows={rows} openKey={props.openKey} onOpen={props.onOpen} />
            </section>
            <ReviewLines />
            <AgentsWorkingMeter count={agents}>
              <AgentsAtWork repos={home.repos} nowMs={now.getTime()} now={now} />
            </AgentsWorkingMeter>
            <EverythingElse now={now} />
          </>
        ) : view === "pinned" ? (
          <PinnedList chats={pinned} onOpen={(ref) => openChat(ref.threadId, ref.environmentId)} />
        ) : (
          <ReposList repos={home.repos} nowMs={now.getTime()} onOpen={props.onShowRepo} />
        )}
      </div>
    </>
  );
}

const STEER_BOX_ID = "desktop-home-steer";

/** The column's top: Home, how many machines and chats, and the few things to start. */
function LeftHeader(props: {
  readonly machines: number;
  readonly working: number;
  /** Null (behind its flag): no Steer button. */
  readonly onSteer: (() => void) | null;
  readonly onNewTicket: () => void;
}) {
  // The heading is a plain label (the brand is the one Home); the footer under the column has
  // every page the old ☰ had.
  const heading = (
    <>
      <span className="text-base leading-tight font-semibold">Home</span>
      <span className="truncate text-xs text-muted-foreground">
        {props.machines} machine{props.machines === 1 ? "" : "s"} · {props.working} chat
        {props.working === 1 ? "" : "s"} working
      </span>
    </>
  );
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col">{heading}</div>
      {props.onSteer ? (
        <TipButton size="icon-sm" variant="ghost" label="Steer (/)" onClick={props.onSteer}>
          <MicIcon />
        </TipButton>
      ) : null}
      <TipButton size="icon-sm" variant="ghost" label="New ticket" onClick={props.onNewTicket}>
        <PlusIcon />
      </TipButton>
    </div>
  );
}

/** The right of the home: what is open, or the summary. */
function RightPane(props: {
  readonly open: HomeOpen | null;
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly rows: ReadonlyArray<UrgentRow>;
  readonly groups: ReturnType<typeof homeWalk>["groups"];
  readonly toTestCount: number;
  readonly firstTest: string | null;
  readonly now: Date;
  readonly apps: ReadonlyArray<string>;
  readonly machines: number;
  readonly working: number;
  readonly workingThreads: ReadonlyArray<string>;
  readonly chatTitle: (threadId: string) => string | null;
  readonly steerText: string;
  readonly onSteer: ((text: string) => void) | null;
  readonly onShow: (open: HomeOpen | null, replace?: boolean) => void;
  readonly onFirst: (key: string) => void;
  readonly onDone: (key: string) => void;
}) {
  const { open } = props;
  // The summary's New ticket opens the same side panel as the column's +.
  const [filing, setFiling] = useState(false);
  // Close replaces the address, so Back never opens it again.
  const close = () => props.onShow(null, historyFor("close") === "replace");
  const closeButton = (
    <TipButton size="icon" variant="ghost" label="Close" onClick={close}>
      <XIcon />
    </TipButton>
  );
  if (open === null) {
    const summary = (
      <HomeSummary
        groups={props.groups}
        toTestCount={props.toTestCount}
        firstTest={props.firstTest}
        machines={props.machines}
        working={props.working}
        onSteer={props.onSteer}
        onNewTicket={() => setFiling(true)}
        onFirst={props.onFirst}
        repos={props.repos}
        nowMs={props.nowMs}
        onOpenRepo={(app) => props.onShow({ kind: "repo", app })}
      />
    );
    return filing ? (
      <>
        {summary}
        <PhoneNewTicket panel onClose={() => setFiling(false)} />
      </>
    ) : (
      summary
    );
  }
  // #15: a repo opens full width, in place of the whole home (DesktopHome).
  if (open.kind === "repo") return null;
  if (open.kind === "ticket") return <PhoneNewTicket panel="inline" onClose={close} />;
  // #14, #61: a chat's full Work Items page, the Review window's own, with the item open; hub-only
  // when no machine has the chat.
  if (open.kind === "items")
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <PaneHeader className="border-b">
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold">Work Items</h2>
          {closeButton}
        </PaneHeader>
        <HomeItems
          open={open}
          title={props.chatTitle(open.threadId) ?? ""}
          working={props.workingThreads.includes(open.threadId)}
        />
      </div>
    );
  if (open.kind === "steer")
    return (
      <Pane title="Steer" end={closeButton}>
        <div className="mx-auto w-full max-w-3xl">
          <SteerInline
            target={{ app: open.app, text: open.app ? "" : props.steerText }}
            apps={open.app ? [open.app] : props.apps}
            onClose={close}
          />
        </div>
      </Pane>
    );
  const row = props.rows.find((entry) => rowKey(entry) === open.key);
  if (!row)
    return (
      <Pane title="For you" end={closeButton}>
        <p className="p-6 text-sm text-muted-foreground">
          This one isn't waiting on you any more (answered, snoozed or still loading).
        </p>
      </Pane>
    );
  const done = () => props.onDone(open.key);
  if (row.kind === "asks")
    return (
      <AnswerRun
        key={row.chat.threadId}
        title={needSourceText(row.chat.asks[0] ?? row.chat)}
        asks={row.chat.asks}
        onBack={null}
        desktop
        end={closeButton}
        onDone={done}
      />
    );
  return (
    <Pane title={row.kind === "hotfix" ? "Hot fix" : "For you"} end={closeButton}>
      <InlinePanelProvider>
        <div className="mx-auto w-full max-w-3xl">
          <NeedSheetContent key={open.key} row={row} now={props.now} onClose={done} />
        </div>
      </InlinePanelProvider>
    </Pane>
  );
}

/**
 * A plain frame for what the right shows: a bar with its name (none when it names itself) and
 * Close, then it, scrolling.
 */
function Pane(props: {
  readonly title: string | null;
  readonly end: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PaneHeader className="border-b">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{props.title ?? ""}</h2>
        {props.end}
      </PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
    </div>
  );
}

/** Nothing picked: one Steer box, what is waiting by kind, and how to walk through it. */
function HomeSummary(props: {
  readonly groups: ReturnType<typeof homeWalk>["groups"];
  readonly toTestCount: number;
  readonly firstTest: string | null;
  readonly machines: number;
  readonly working: number;
  /** Null (behind its flag): no Steer box. */
  readonly onSteer: ((text: string) => void) | null;
  readonly onNewTicket: () => void;
  readonly onFirst: (key: string) => void;
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpenRepo: (app: string) => void;
}) {
  const { urgent, answers } = props.groups;
  const tiles: ReadonlyArray<{
    label: string;
    count: number;
    tone: string;
    first: string | null;
  }> = [
    {
      label: "Urgent",
      count: urgent.length,
      tone: "text-destructive",
      first: urgent[0] ? rowKey(urgent[0]) : null,
    },
    {
      label: "Answers",
      count: answers.length,
      tone: "text-guest-foreground",
      first: answers[0] ? rowKey(answers[0]) : null,
    },
    {
      label: "Ready to test",
      count: props.toTestCount,
      tone: "text-foreground",
      first: props.firstTest,
    },
  ];
  // Needs you types on: one tile per type that has something, then Ready to test.
  const typedTiles = props.groups.typed?.map((group) => ({
    label: NEED_TYPE_LABEL[group.type],
    count: group.count,
    tone: GROUP_TONE_TEXT[group.type],
    first: group.rows[0] ? rowKey(group.rows[0]) : null,
  }));
  const shownTiles = typedTiles ? [...typedTiles, tiles[2]!] : tiles;
  const waiting = typedTiles
    ? typedTiles.reduce((sum, tile) => sum + tile.count, 0) + props.toTestCount
    : urgent.length + answers.length + props.toTestCount;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-semibold">
            {waiting === 0 ? "Nothing is waiting on you" : `${waiting} waiting on you`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {props.working} chat{props.working === 1 ? "" : "s"} working on {props.machines} machine
            {props.machines === 1 ? "" : "s"}. Pick something on the left, or press J to start at
            the top.
          </p>
        </div>
        {props.onSteer ? <SteerBox onSteer={props.onSteer} /> : null}
        <div className="grid grid-cols-3 gap-3">
          {shownTiles.map((tile) => (
            <button
              key={tile.label}
              type="button"
              disabled={tile.first === null}
              onClick={() => tile.first && props.onFirst(tile.first)}
              className="flex cursor-pointer flex-col gap-1 rounded-xl border bg-card p-4 text-left hover:border-ring/50 disabled:cursor-default disabled:hover:border-border"
            >
              <span
                className={cn("text-3xl font-semibold tabular-nums", tile.count > 0 && tile.tone)}
              >
                {tile.count}
              </span>
              <span className="text-sm text-muted-foreground">{tile.label}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <button
            type="button"
            onClick={props.onNewTicket}
            className="flex cursor-pointer flex-col items-start gap-2 self-start rounded-xl border border-dashed bg-card p-4 text-left hover:border-ring/50"
          >
            <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary">
              <PlusIcon className="size-4" />
            </span>
            <span className="text-sm font-semibold">New ticket</span>
            <span className="text-xs text-muted-foreground">
              A bug, a question or a change, with pictures. It goes on the repo's page.
            </span>
          </button>
          <DeveloperAgents repos={props.repos} nowMs={props.nowMs} onOpenRepo={props.onOpenRepo} />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>
            <kbd className="rounded border px-1">J</kbd> /{" "}
            <kbd className="rounded border px-1">K</kbd> next and previous
            {props.onSteer ? (
              <>
                {" "}
                · <kbd className="rounded border px-1">/</kbd> Steer
              </>
            ) : null}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Home's one Steer box ("/" focuses it). */
function SteerBox(props: { readonly onSteer: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex h-11 items-center gap-2 rounded-full border bg-background ps-4 pe-1.5 shadow-xs focus-within:border-ring"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSteer(text.trim());
      }}
    >
      <MicIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <input
        id={STEER_BOX_ID}
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-label="Steer anything"
        placeholder={`Steer anything: "Precon: vendor history next, park drawing compare"`}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <kbd className="rounded border px-1.5 text-2xs text-muted-foreground">/</kbd>
      <Button type="submit" size="sm">
        Steer
      </Button>
    </form>
  );
}

/**
 * #33: each repo's two developer agents (front-end and developer), one click from home. A dot
 * says how each is doing; a click opens its chat, or the repo when it has no live chat.
 */
function DeveloperAgents(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpenRepo: (app: string) => void;
}) {
  const openChat = useOpenChat();
  // each repo's Work Items page, one click from here (behind its flag).
  const itemsPage = useRepoItemsLinks();
  const itemsHome = useItemsHome();
  const toTest = (app: string) =>
    (itemsHome?.repos.find((entry) => entry.app === app)?.chats ?? []).reduce(
      (sum, chat) => sum + chat.counts.test,
      0,
    );
  const repos = props.repos.filter((repo) =>
    repo.roster.some((agent) => DEV_ROLES.includes(agent.role)),
  );
  return (
    <section className="flex min-w-0 flex-col rounded-xl border bg-card">
      <h3 className="border-b px-4 py-2.5 text-sm font-semibold">Developer agents</h3>
      {repos.length === 0 ? (
        <p className="p-4 text-xs text-muted-foreground">No repo has its agents yet.</p>
      ) : (
        <ul className="flex max-h-72 flex-col overflow-y-auto py-1">
          {repos.map((repo) => (
            <li key={repo.app} className="flex items-center gap-2 px-4 py-1">
              <Tip tip={`Open ${repo.app}'s page`}>
                <button
                  type="button"
                  onClick={() => props.onOpenRepo(repo.app)}
                  className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm hover:underline"
                >
                  {repo.app}
                </button>
              </Tip>
              {itemsPage.on ? (
                <Tip tip={`Open ${repo.app}'s Work Items, on the first item to test`}>
                  <a
                    href={itemsPage.href(repo.app)}
                    onClick={linkClick(() => itemsPage.open(repo.app))}
                    data-repo-items-link=""
                    className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-primary/40 bg-primary/8 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/15"
                  >
                    Work Items
                    {toTest(repo.app) > 0 ? (
                      <span className="rounded-full bg-guest/15 px-1.5 text-2xs text-guest-foreground">
                        {toTest(repo.app)} to test
                      </span>
                    ) : null}
                  </a>
                </Tip>
              ) : null}
              {DEV_ROLES.map((role) => {
                const agent = repo.roster.find((entry) => entry.role === role);
                if (!agent) return null;
                const chat = agentChat(agent, props.nowMs);
                const look = agentLook(agent, props.nowMs);
                return (
                  <Tip
                    key={role}
                    tip={`${roleShort(role)}: ${agentLine(agent, props.nowMs)}${chat ? "" : " (opens the repo)"}`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        chat
                          ? openChat(chat.threadId, chat.environmentId ?? null)
                          : props.onOpenRepo(repo.app)
                      }
                      className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs hover:bg-muted"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "size-1.5 rounded-full",
                          look === "waiting"
                            ? "bg-warning"
                            : look === "working"
                              ? "bg-info"
                              : look === "idle"
                                ? "bg-success"
                                : "bg-muted-foreground/30",
                        )}
                      />
                      {roleShort(role)}
                    </button>
                  </Tip>
                );
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const DEV_ROLES: ReadonlyArray<HomeRepo["roster"][number]["role"]> = ["frontend", "developer"];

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
  readonly groups: ReturnType<typeof homeWalk>["groups"];
  readonly now: Date;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
}) {
  const { groups, now } = props;
  // #95: the one Needs you number (the same as the sidebar and the phone), with its groups.
  const needsYou = useNeedsYouCount();
  const typed = groups.typed;
  // Types on: the number and its groups count exactly what is listed below (a chat's questions
  // one each, as its row says).
  const total = typed
    ? typed.reduce((sum, group) => sum + group.count, 0)
    : needsYou
      ? needsYou.total
      : groups.urgent.length + groups.answers.length;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex flex-wrap items-baseline gap-2 text-sm font-semibold">
        {needsYou ? "Needs you" : "For you"}
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{total}</span>
        {typed ? (
          <span className="text-xs font-normal text-muted-foreground">
            {typed.map((group) => `${NEED_TYPE_LABEL[group.type]} ${group.count}`).join(" · ")}
          </span>
        ) : needsYou ? (
          <NeedsGroupsLine count={needsYou} />
        ) : null}
        <span className="ms-auto text-xs font-normal text-muted-foreground max-md:hidden">
          <kbd className="rounded border px-1">J</kbd> <kbd className="rounded border px-1">K</kbd>{" "}
          to step
        </span>
      </h2>
      {typed ? (
        <TypedGroups groups={typed} now={now} openKey={props.openKey} onOpen={props.onOpen} />
      ) : null}
      <div className={cn(typed && "hidden")}>
        <GroupTitle title="Urgent" count={groups.urgent.length} tone="red" />
        {groups.urgent.length === 0 ? (
          <Empty>Nothing urgent.</Empty>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {groups.urgent.map((row) => (
              <li key={rowKey(row)}>
                <UrgentCard
                  row={row}
                  now={now}
                  selected={props.openKey === rowKey(row)}
                  onOpen={() => props.onOpen(rowKey(row))}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={cn(typed && "hidden")}>
        <GroupTitle title="Answers" count={groups.answers.length} tone="purple" />
        {groups.answers.length === 0 ? (
          <Empty>No questions waiting.</Empty>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {groups.answers.map((row) => (
              <li key={rowKey(row)}>
                <AnswerCard
                  row={row}
                  now={now}
                  selected={props.openKey === rowKey(row)}
                  onOpen={() => props.onOpen(rowKey(row))}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <EverythingElse now={now} />
    </section>
  );
}

/** The row open on the right. */
const SELECTED = "border-ring bg-accent ring-1 ring-ring/40 hover:bg-accent";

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
      .then(() => refreshNeeds())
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
                afterUnsnooze(snooze({ need: { threadId: need.threadId, item: need.item } }, null))
              }
            />
          ))}
          {snoozedTickets.map((ticket) => (
            <ElseRow
              key={`t:${ticket.id}`}
              title={`Hot fix · ${ticket.title}`}
              detail={[ticket.app, backAt(ticket.until)].filter(Boolean).join(" · ")}
              action="Un-snooze"
              onClick={() => afterUnsnooze(snooze({ ticket }, null))}
            />
          ))}
          {snoozedRows.map((row) => (
            <ElseRow
              key={row.key}
              title={row.title}
              detail={[row.detail, backAt(row.until)].filter(Boolean).join(" · ")}
              action="Un-snooze"
              onClick={() =>
                afterUnsnooze(
                  snooze(
                    {
                      row: { key: row.key, rowAt: row.rowAt, title: row.title, detail: row.detail },
                    },
                    null,
                  ),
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

const GROUP_TONE: Record<NeedType, "red" | "purple" | "muted"> = {
  blocking: "red",
  question: "purple",
  "pre-release": "muted",
  "post-release": "muted",
};
const GROUP_TONE_TEXT: Record<NeedType, string> = {
  blocking: "text-destructive",
  question: "text-guest-foreground",
  "pre-release": "text-foreground",
  "post-release": "text-foreground",
};

/**
 * Needs you by type, in the hub's order: Blocking, Question, Pre-release,
 * Post-release. Each group's number counts its asks; every row carries its type's badge.
 */
function TypedGroups(props: {
  readonly groups: ReadonlyArray<TypeGroup>;
  readonly now: Date;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
}) {
  return (
    <>
      {props.groups.map((group) => (
        <div key={group.type} data-need-group={group.type}>
          <GroupTitle
            title={NEED_TYPE_LABEL[group.type]}
            count={group.count}
            tone={GROUP_TONE[group.type]}
          />
          <ul className="flex flex-col gap-1.5">
            {group.rows.map((row) => {
              const key = rowKey(row);
              const card = {
                row,
                now: props.now,
                selected: props.openKey === key,
                onOpen: () => props.onOpen(key),
                needType: group.type,
              };
              return (
                <li key={key}>
                  {isAnswerRow(row) ? <AnswerCard {...card} /> : <UrgentCard {...card} />}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}

/** An Urgent row: what it is, where you can act, and its choices right on the card. */
function UrgentCard(props: {
  readonly row: UrgentRow;
  readonly now: Date;
  readonly selected: boolean;
  readonly onOpen: () => void;
  /** Needs you types on: the row's type, shown as a badge. */
  readonly needType?: NeedType | undefined;
}) {
  const { row, now } = props;
  const [busy, setBusy] = useState(false);
  const machineOf = useMachineOf();
  const links = useRepoLinks();
  const red = isRed(row);
  const view =
    row.kind === "need"
      ? {
          context: [
            needSourceText(row.need, { item: "number", fallback: "" }),
            onMachine(machineOf(row.need.environmentId, row.need.machine, row.need.threadId)),
          ]
            .filter(Boolean)
            .join(" · "),
          title: row.need.item?.title ?? shortLinks(row.need.text),
          text: row.need.item ? shortLinks(row.need.text) : null,
          settled: row.need.maybeSettled === true,
        }
      : row.kind === "hotfix"
        ? {
            context: [
              row.ticket.app,
              row.ticket.who,
              row.ticket.agent
                ? onMachine(
                    machineOf(
                      row.ticket.agent.environmentId,
                      row.ticket.agent.machine,
                      row.ticket.agent.threadId,
                    ),
                  )
                : null,
            ]
              .filter(Boolean)
              .join(" · "),
            title: row.ticket.title,
            text: shortLinks(ticketNext(row.ticket).next),
            settled: false,
          }
        : null;
  if (!view) return null;
  // Choices answer the item's block right from the card; anything else opens on the right.
  const need = row.kind === "need" ? row.need : null;
  const answerable = need !== null && (need.item !== null || need.batch !== undefined);
  const choices = answerable && need.deploy === undefined ? need.options : [];
  const choose = (option: string) => {
    if (!need || !answerable) return;
    setBusy(true);
    void answerNeed(need, option)
      .then(() => refreshNeeds())
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <div
      aria-current={props.selected ? "true" : undefined}
      className={cn(
        "flex flex-col gap-1 rounded-lg border border-l-4 bg-card px-3 py-2",
        props.selected && SELECTED,
        red ? "border-l-destructive" : "border-l-warning",
      )}
    >
      <button
        type="button"
        onClick={props.onOpen}
        className="flex cursor-pointer flex-col gap-1 text-left"
      >
        <span className="flex w-full items-center gap-1.5 text-xs">
          <TypeChip type={urgentRowType(row)} />
          {props.needType ? <NeedTypeBadge type={props.needType} /> : null}
          {view.settled ? <MaybeSettledTag /> : null}
        </span>
        {/* Who is asking, in full: repo › agent › Work Item. */}
        <span className="text-xs leading-snug text-muted-foreground">{view.context}</span>
        <span className="line-clamp-1 text-sm font-semibold">{view.title}</span>
        {view.text ? (
          <span className="line-clamp-2 text-xs text-muted-foreground">{view.text}</span>
        ) : null}
        {props.needType && row.kind === "need" ? (
          <NeedWhyRec why={row.need.why} rec={row.need.rec} />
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
        <OpenNeedLink link={urgentRowLink(row, links.href)} />
        <span className="ms-auto flex items-center gap-2 text-xs text-muted-foreground">
          {timeAgo(row.at, now)}
        </span>
      </span>
    </div>
  );
}

/** An Answers row: a chat's questions, a chat waiting on an approval, or a raised question. */
function AnswerCard(props: {
  readonly row: UrgentRow;
  readonly now: Date;
  readonly selected: boolean;
  readonly onOpen: () => void;
  /** Needs you types on: the row's type (a chat's questions: the highest), shown as a badge. */
  readonly needType?: NeedType | undefined;
}) {
  const { row, now } = props;
  const machineOf = useMachineOf();
  const links = useRepoLinks();
  // #98 gap 7: name the chat or repo, and "Agent asks" for the pinned entry (not "#0").
  const view =
    row.kind === "asks"
      ? {
          title: `${row.chat.asks.length} question${row.chat.asks.length === 1 ? "" : "s"} · ${askChatSource(row.chat)}`,
          detail: `${onMachine(
            machineOf(
              row.chat.asks[0]?.environmentId,
              row.chat.asks[0]?.machine,
              row.chat.threadId,
            ),
          )} · waiting on you · ${timeAgo(row.at, now)}`,
          settled: row.chat.asks.some((ask) => ask.maybeSettled),
        }
      : row.kind === "chat"
        ? {
            title: `${row.reason === "approval" ? "1 approval" : "1 question"} · ${row.app ?? row.title}`,
            detail: `${row.title} · ${onMachine(machineOf(row.environmentId))}`,
            settled: false,
          }
        : row.kind === "need"
          ? {
              title: `Question · ${row.need.chat ?? row.need.app ?? "A chat"}`,
              detail: `${onMachine(machineOf(row.need.environmentId, row.need.machine, row.need.threadId))} · ${shortLinks(row.need.text)}`,
              settled: row.need.maybeSettled === true,
            }
          : null;
  if (!view) return null;
  return (
    <div
      aria-current={props.selected ? "true" : undefined}
      className={cn(
        "flex w-full items-center gap-1 rounded-lg border border-l-4 border-l-guest bg-card pe-1.5 hover:bg-muted/60",
        props.selected && SELECTED,
      )}
    >
      <button
        type="button"
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2 ps-2.5 text-left"
      >
        <TypeBadge type={urgentRowType(row)} />
        <span className="min-w-0 flex-1">
          {props.needType ? (
            <NeedTypeBadge type={props.needType} className="mb-0.5 inline-block" />
          ) : null}
          <span className="block text-sm leading-snug font-semibold">{view.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{view.detail}</span>
          {view.settled ? <MaybeSettledTag /> : null}
        </span>
      </button>
      <OpenNeedLink link={urgentRowLink(row, links.href)} />
    </div>
  );
}

/** Repos busiest first, one line each; a repo opens its page on the right. */
function ReposList(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpen: (app: string) => void;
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
    <section className="flex flex-col gap-1.5">
      <h2 className="flex items-baseline gap-2 text-sm font-semibold">
        Repos
        <span className="text-xs font-normal text-muted-foreground">busiest first</span>
      </h2>
      {props.repos.length === 0 ? (
        <Empty>Loading the repos…</Empty>
      ) : (
        <ul className="flex flex-col">
          {shown.map((repo) => (
            <li key={repo.app}>
              <RepoRow
                repo={repo}
                chips={(waiting.get(repo.app) ?? empty).chips}
                nowMs={props.nowMs}
                onOpen={() => props.onOpen(repo.app)}
              />
            </li>
          ))}
        </ul>
      )}
      {quiet.length > 0 ? (
        <button
          type="button"
          onClick={() => setShowQuiet(!showQuiet)}
          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60"
        >
          <span className="min-w-0 flex-1 truncate">
            {showQuiet ? "Hide quiet repos" : `Quiet: ${quiet.map((repo) => repo.app).join(" · ")}`}
          </span>
          <ChevronDownIcon
            className={cn("size-3 shrink-0 transition-transform", showQuiet && "rotate-180")}
          />
        </button>
      ) : null}
    </section>
  );
}

/** One repo: its name, what waits on Rigo there, and a dot per agent. */
function RepoRow(props: {
  readonly repo: HomeRepo;
  readonly chips: ReturnType<typeof waitingFor>["chips"];
  readonly nowMs: number;
  readonly onOpen: () => void;
}) {
  const { repo } = props;
  // The sidebar's Repos view has no logos (Rigo: they add noise to a short list).
  const viewsOn = useReleaseFlag(SIDEBAR_VIEWS_FLAG);
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-muted/60"
    >
      {viewsOn ? null : <RepoBadge app={repo.app} />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{repo.app}</span>
          <span aria-hidden className="flex shrink-0 gap-0.5">
            {repo.roster.map((agent) => (
              <span
                key={agent.role}
                className={cn("size-1.5 rounded-full", LOOK_DOT[agentLook(agent, props.nowMs)])}
              />
            ))}
          </span>
        </span>
        {props.chips.length > 0 ? (
          <span className="flex flex-wrap gap-1">
            {props.chips.map((chip) => (
              <span
                key={chip.label}
                className={cn(
                  "rounded-full px-1.5 text-2xs leading-4 font-semibold",
                  CHIP_TONE[chip.tone],
                )}
              >
                {chip.label}
              </span>
            ))}
          </span>
        ) : null}
        {repo.now ? (
          <span className="truncate text-2xs text-muted-foreground">{repo.now}</span>
        ) : null}
      </span>
    </button>
  );
}

/** Who's on what, muted: nothing here needs Rigo. A row opens the agent's chat. */
function AgentsAtWork(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly now: Date;
}) {
  const openChat = useOpenChat();
  const machineOf = useMachineOf();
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
                        onMachine(machineOf(agent.environmentId, agent.machine, agent.threadId)),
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
