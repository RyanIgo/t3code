import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  ChevronDownIcon,
  CircleDotIcon,
  FolderGit2Icon,
  GaugeIcon,
  MenuIcon,
  MessagesSquareIcon,
  MicIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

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
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import {
  useConnectedEnvironmentIds,
  useIssuesSupported,
  usePullRequestsSupported,
} from "~/state/environments";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import type { FleetHubSearch } from "../FleetHubPage";
import { MachinesAttentionDot, useMachines } from "../machines/MachineHealth";
import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import { needAnswerBody, needSource, refreshNeeds } from "../needs/needsData";
import { NeedsGroupsLine, useNeedsYouCount } from "../needs/needsCount";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { NeedSheetContent } from "../phoneNow/NeedSheet";
import { AnswerRun } from "../phoneNow/PhoneAnswerPage";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { InlinePanelProvider } from "../phoneNow/panelTitle";
import {
  onMachine,
  refreshPhoneNow,
  shortLinks,
  snoozeRow,
  snoozeTicket,
  ticketNext,
  testGroupLines,
  toTestByChat,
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
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { timeAgo } from "../workItems/workItems";
import { WorkItemsPanel } from "../workItems/WorkItemsPanel";
import { changeWorkItems } from "../workItems/workItemsStore";
import {
  agentsAtWork,
  forYouGroups,
  type HomeOpen,
  homeOpenKey,
  homeOpenSearch,
  homeWalk,
  nextAfter,
  orderRepos,
  parseHomeOpen,
  roleShort,
  rowKey,
  stepKey,
  testKey,
} from "./desktopHomeData";
import { DesktopRepoPage } from "./DesktopRepoPage";
import { CONNECT_GRACE_MS, itemsChatPlace } from "./itemsChat";
import { LOOK_DOT, PaneHeader, RepoBadge } from "./desktopParts";
import { FOR_YOU_LIST_ID, resetHomeView, showHomeChats } from "./homeSidebar";
import { Tip, TipButton } from "../TipButton";
import { SteerInline } from "./SteerPanel";
import { useRepoLinks } from "../useRepoLinks";
import { columnSearch, historyFor, useNavRules } from "../navRules";
import { SteerPanel } from "./SteerPanel";
import { useSidebar } from "~/components/ui/sidebar";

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

type TestRow = ReturnType<typeof useUrgentRows>["data"]["toTest"][number];

const testOpen = (row: TestRow): HomeOpen => ({
  kind: "items",
  threadId: row.threadId,
  environmentId: row.environmentId ?? null,
  item: row.item.number,
});

/** For you in walk order (J / K and the column), and how a pick lands in the home's address. */
export function useHomeWalk(search: FleetHubSearch) {
  const { data, urgent: rows, chats } = useUrgentRows();
  const navigate = useNavigate();
  const links = useRepoLinks();
  const chatOf = useChatOf();
  const open = parseHomeOpen(search);
  const openKey = homeOpenKey(open);
  const { groups, listed, testsInOrder, keys, total } = homeWalk(rows, data.toTest);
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
    const test = data.toTest.find((row) => testKey(row.threadId, row.item.number) === key);
    show(
      test
        ? testOpen({
            ...test,
            environmentId: test.environmentId ?? chatOf(test.threadId)?.environmentId ?? null,
          })
        : { kind: "row", key },
      replace,
    );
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
  const navRules = useNavRules();
  const { open: sidebarOpen } = useSidebar();
  const columnInPage = navRules && !sidebarOpen;

  // J / K step through For you; "/" goes to Steer. J / K replace the address so Back leaves the
  // home's walk-through in one step.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (typingIn(event)) return;
    if (event.key === "j" || event.key === "J") openByKey(stepKey(keys, openKey, 1), true);
    else if (event.key === "k" || event.key === "K") openByKey(stepKey(keys, openKey, -1), true);
    else if (event.key === "/") {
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

  // #15: a repo has the whole page; its Back to home returns here.
  if (open?.kind === "repo")
    return (
      <AtComputerProvider>
        <div className="flex min-h-0 flex-1 flex-col bg-muted/30">
          <DesktopRepoPage
            key={open.app}
            app={open.app}
            onClose={() => show(null)}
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
      chatTitle={(threadId) =>
        data.toTest.find((row) => row.threadId === threadId)?.chat ??
        chatOf(threadId)?.title ??
        null
      }
      steerText={steerText}
      onSteer={(text) => {
        setSteerText(text);
        show({ kind: "steer", app: null });
      }}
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
  const navRules = useNavRules();
  const search = useLocation({
    select: (location) =>
      columnSearch(location.pathname, location.search as FleetHubSearch, navRules),
  });
  const { chats, groups, openKey, data, show, openByKey } = useHomeWalk(search);
  // Steer and New ticket open beside the page you are on, not on the home.
  const [steer, setSteer] = useState<{ app: string | null; text: string } | null>(null);
  const [filing, setFiling] = useState(false);
  const home = useHubHome();
  const machines = useMachines();
  const now = new Date(useNowMinute());
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  return (
    <AtComputerProvider>
      <LeftHeader
        machines={machines.length}
        working={working.length}
        apps={home.repos.map((repo) => repo.app)}
        onSteer={() =>
          navRules ? setSteer({ app: null, text: "" }) : show({ kind: "steer", app: null })
        }
        onNewTicket={() => (navRules ? setFiling(true) : show({ kind: "ticket" }))}
        rules={navRules}
        onHome={() => {
          // #33: Home resets the whole page: nothing open, list at the top.
          resetHomeView();
          show(null);
        }}
      />
      <div
        id={FOR_YOU_LIST_ID}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-3 scrollbar-gutter-both"
      >
        <ForYou
          groups={groups}
          now={now}
          toTest={data.toTest}
          openKey={openKey}
          onOpen={(key) => openByKey(key)}
        />
        <ReposList
          repos={home.repos}
          nowMs={now.getTime()}
          onOpen={(app) => show({ kind: "repo", app })}
        />
        <AgentsAtWork repos={home.repos} nowMs={now.getTime()} now={now} />
      </div>
      {navRules ? (
        <SteerPanel
          target={steer}
          apps={home.repos.map((repo) => repo.app)}
          onClose={() => setSteer(null)}
        />
      ) : null}
      {filing ? <PhoneNewTicket panel onClose={() => setFiling(false)} /> : null}
    </AtComputerProvider>
  );
}

const STEER_BOX_ID = "desktop-home-steer";

/** The column's top: Home, how many machines and chats, and the few things to start. */
function LeftHeader(props: {
  readonly machines: number;
  readonly working: number;
  readonly apps: ReadonlyArray<string>;
  readonly onSteer: () => void;
  readonly onNewTicket: () => void;
  readonly onHome: () => void;
  /**
   * With the rules the heading is a plain label (the brand is the one Home) and the ☰ is gone
   * (the footer under the column has every page it had).
   */
  readonly rules: boolean;
}) {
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
      {props.rules ? (
        <div className="flex min-w-0 flex-1 flex-col">{heading}</div>
      ) : (
        <button
          type="button"
          onClick={props.onHome}
          className="flex min-w-0 flex-1 cursor-pointer flex-col text-left"
        >
          {heading}
        </button>
      )}
      <TipButton size="icon-sm" variant="ghost" label="Steer (/)" onClick={props.onSteer}>
        <MicIcon />
      </TipButton>
      <TipButton size="icon-sm" variant="ghost" label="New ticket" onClick={props.onNewTicket}>
        <PlusIcon />
      </TipButton>
      {props.rules ? null : <HomeMenu apps={props.apps} />}
    </div>
  );
}

/** True once `ms` have passed since `key` was first seen: a machine's grace to connect (#61). */
function useWaited(ms: number, key: string): boolean {
  const [waitedKey, setWaitedKey] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-shot timer per opened chat
  useEffect(() => {
    const timer = window.setTimeout(() => setWaitedKey(key), ms);
    return () => window.clearTimeout(timer);
  }, [ms, key]);
  return waitedKey === key;
}

/** A chat's Work Items on the machine that has it, or hub-only when none is connected (#61). */
function HomeItems(props: {
  readonly open: Extract<HomeOpen, { kind: "items" }>;
  readonly title: string;
  readonly working: boolean;
}) {
  const { open } = props;
  const waited = useWaited(CONNECT_GRACE_MS, `${open.threadId}:${open.environmentId ?? ""}`);
  const place = itemsChatPlace(
    open,
    useVisibleThreadShells(open.environmentId === null),
    useAtomValue(primaryEnvironmentIdAtom),
    useConnectedEnvironmentIds(),
    waited,
  );
  if (place === null)
    return <p className="p-6 text-sm text-muted-foreground">Connecting to this machine…</p>;
  return (
    <div className="flex min-h-0 flex-1">
      <WorkItemsPanel
        key={`${open.threadId}:${open.item ?? ""}`}
        threadRef={{
          environmentId: place.environmentId as EnvironmentId,
          threadId: open.threadId as ThreadId,
        }}
        offline={!place.live}
        title={props.title}
        working={props.working}
        item={open.item}
        linksBeside
      />
    </div>
  );
}

/** The right of the home: what is open, or the summary. */
function RightPane(props: {
  readonly open: HomeOpen | null;
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly rows: ReadonlyArray<UrgentRow>;
  readonly groups: ReturnType<typeof forYouGroups>;
  readonly toTestCount: number;
  readonly firstTest: string | null;
  readonly now: Date;
  readonly apps: ReadonlyArray<string>;
  readonly machines: number;
  readonly working: number;
  readonly workingThreads: ReadonlyArray<string>;
  readonly chatTitle: (threadId: string) => string | null;
  readonly steerText: string;
  readonly onSteer: (text: string) => void;
  readonly onShow: (open: HomeOpen | null, replace?: boolean) => void;
  readonly onFirst: (key: string) => void;
  readonly onDone: (key: string) => void;
}) {
  const { open } = props;
  const navRules = useNavRules();
  // The summary's New ticket opens the same side panel as the column's +.
  const [filing, setFiling] = useState(false);
  // Close replaces the address, so Back never opens it again.
  const close = () => props.onShow(null, historyFor("close", navRules) === "replace");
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
        onNewTicket={() => (navRules ? setFiling(true) : props.onShow({ kind: "ticket" }))}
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
      <Pane title={navRules ? "Steer" : null} end={closeButton}>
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
        title={needSource(row.chat.asks[0] ?? row.chat).join(" › ") || "A chat"}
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
  readonly groups: ReturnType<typeof forYouGroups>;
  readonly toTestCount: number;
  readonly firstTest: string | null;
  readonly machines: number;
  readonly working: number;
  readonly onSteer: (text: string) => void;
  readonly onNewTicket: () => void;
  readonly onFirst: (key: string) => void;
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpenRepo: (app: string) => void;
}) {
  const [text, setText] = useState("");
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
  const waiting = urgent.length + answers.length + props.toTestCount;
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
        <div className="grid grid-cols-3 gap-3">
          {tiles.map((tile) => (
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
            <kbd className="rounded border px-1">K</kbd> next and previous ·{" "}
            <kbd className="rounded border px-1">/</kbd> Steer
          </span>
        </div>
      </div>
    </div>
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

/** ☰: the pages visited now and then; a dot when a machine needs attention. */
function HomeMenu(props: { readonly apps: ReadonlyArray<string> }) {
  const navigate = useNavigate();
  const pullRequests = usePullRequestsSupported();
  const issues = useIssuesSupported();
  const { setView } = useFleetSidebarView();
  // #95: Classic home and the Repos board retired; the left panel's Repos covers the board.
  const links = useRepoLinks();
  const hub = (page: string) => void navigate({ to: "/hub/$page", params: { page } });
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
      open: () => {
        setView("all");
        showHomeChats(true);
      },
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
      <Tip tip="More: machines, repos, settings">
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
      </Tip>
      <MenuPopup align="end">
        <MenuSub>
          <MenuSubTrigger>
            <FolderGit2Icon />
            Repos
          </MenuSubTrigger>
          <MenuSubPopup>
            {props.apps.map((app) => (
              <MenuItem key={app} onClick={() => links.open(app)}>
                {app}
              </MenuItem>
            ))}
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

export function ForYou(props: {
  readonly groups: ReturnType<typeof forYouGroups>;
  readonly now: Date;
  readonly toTest: ReadonlyArray<TestRow>;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
}) {
  const { groups, now } = props;
  // #95: the one Needs you number (the same as the sidebar and the phone), with its groups.
  const needsYou = useNeedsYouCount();
  const total = needsYou
    ? needsYou.total
    : groups.urgent.length + groups.answers.length + props.toTest.length;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex flex-wrap items-baseline gap-2 text-sm font-semibold">
        {needsYou ? "Needs you" : "For you"}
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{total}</span>
        {needsYou ? <NeedsGroupsLine count={needsYou} /> : null}
        <span className="ms-auto text-xs font-normal text-muted-foreground max-md:hidden">
          <kbd className="rounded border px-1">J</kbd> <kbd className="rounded border px-1">K</kbd>{" "}
          to step
        </span>
      </h2>
      <div>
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
      <div>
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
      {props.toTest.length > 0 ? (
        <div>
          <GroupTitle title="Ready to test" count={props.toTest.length} tone="muted" />
          <ReadyToTest toTest={props.toTest} openKey={props.openKey} onOpen={props.onOpen} />
        </div>
      ) : null}
      <EverythingElse now={now} />
    </section>
  );
}

/**
 * Ready to test grouped by where it came from (#14): a header per chat (its name, repo and the
 * machine it runs on), its items under it. An item opens that chat's Work Items on the right.
 */
function ReadyToTest(props: {
  readonly toTest: ReadonlyArray<TestRow>;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
}) {
  const machineOf = useMachineOf();
  const chatOf = useChatOf();
  return (
    <ul className="flex flex-col">
      {toTestByChat(props.toTest).map((group, index) => {
        const keys = group.rows.map((row) => testKey(row.threadId, row.item.number));
        const active = props.openKey !== null && keys.includes(props.openKey);
        const first = keys[0];
        const lines = testGroupLines(
          group,
          chatOf(group.threadId)?.title ?? null,
          machineOf(group.environmentId, group.machine, group.threadId),
        );
        return (
          <li
            key={group.threadId}
            className={cn("flex flex-col py-1.5", index > 0 && "border-t border-border/60")}
          >
            {/* The chat's header opens its first item (#14). */}
            <button
              type="button"
              onClick={() => first && props.onOpen(first)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted/70",
                active && "bg-accent/60",
              )}
            >
              <RepoBadge app={group.app ?? "?"} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold">{lines.title}</span>
                {lines.detail ? (
                  <span className="block truncate text-2xs text-muted-foreground">
                    {lines.detail}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {group.rows.length}
              </span>
            </button>
            <ul
              className={cn(
                "ms-4 mt-0.5 flex flex-col border-s-2 ps-1.5 transition-colors",
                active ? "border-primary" : "border-border",
              )}
            >
              {group.rows.map((row) => {
                const key = testKey(row.threadId, row.item.number);
                const selected = props.openKey === key;
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      onClick={() => props.onOpen(key)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted/70 active:bg-muted",
                        selected && "bg-primary/10 font-medium text-foreground hover:bg-primary/15",
                      )}
                    >
                      <TypeBadge type="test" className="size-5" />
                      <span className="min-w-0 flex-1 truncate text-sm">
                        #{row.item.number} {row.item.title}
                      </span>
                      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                        {row.toTest} check{row.toTest === 1 ? "" : "s"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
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
  readonly selected: boolean;
  readonly onOpen: () => void;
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
            [...needSource(row.need), row.need.item ? `#${row.need.item.number}` : null]
              .filter(Boolean)
              .join(" › "),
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
    void changeWorkItems(need.threadId, needAnswerBody(need, option))
      .then(() => Promise.all([refreshPhoneNow(), refreshNeeds()]))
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
          {view.settled ? <MaybeSettledTag /> : null}
        </span>
        {/* Who is asking, in full: repo › agent › Work Item. */}
        <span className="text-xs leading-snug text-muted-foreground">{view.context}</span>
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
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-muted/60"
    >
      <RepoBadge app={repo.app} />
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
