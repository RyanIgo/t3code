import { useLocation, useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { FleetHubSearch } from "../FleetHubPage";
import { useMachines } from "../machines/MachineHealth";
import { needSourceText } from "../needs/needsData";
import { NeedSheetContent } from "../phoneNow/NeedSheet";
import { AnswerRun } from "../phoneNow/PhoneAnswerPage";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { NewTicketPanel } from "../quickTicket/QuickTicketButton";
import { InlinePanelProvider } from "../phoneNow/panelTitle";
import { onMachine, type UrgentRow } from "../phoneNow/phoneNowData";
import { AtComputerProvider, useChatOf, useMachineOf, useOpenChat } from "../phoneNow/phoneParts";
import { useUrgentRows } from "../phoneNow/urgentRows";
import {
  agentChat,
  agentLine,
  agentLook,
  type HomeRepo,
  repoAgentStatus,
  useHubHome,
} from "../phoneRepos/phoneReposData";
import { timeAgo } from "../workItems/workItems";
import {
  agentsAtWork,
  type HomeOpen,
  homeOpenKey,
  homeOpenSearch,
  nextAfter,
  parseHomeOpen,
  roleShort,
  rowKey,
  stepKey,
} from "./desktopHomeData";
import { DesktopRepoPage } from "./DesktopRepoPage";
import { HomeItems } from "./ChatItemsPane";
import { LOOK_DOT, PaneHeader } from "./desktopParts";
import {
  AGENT_STATUS_DOT,
  agentAsks,
  agentAsksIn,
  agentStatusLine,
  ONE_AGENT_STATUS_FLAG,
} from "../agentStatus";
import { useReleaseFlag } from "../releaseFlags";
import { FOR_YOU_LIST_ID, usePhonePanel } from "./homeSidebar";
import { Tip, TipButton } from "../TipButton";
import { SteerInline } from "./SteerPanel";
import { useRepoLinks } from "../useRepoLinks";
import { columnSearch, historyFor } from "../navRules";
import { useSidebar } from "~/components/ui/sidebar";
import { linkClick } from "../fleetLinks";
import { type ItemsHomeView, useItemsHome } from "../home/itemsHomeData";
import { RepoAgentPanel } from "../sidebar/RepoAgentCards";
import { RepoOrderList } from "../sidebar/RepoOrderList";
import { useOneList, WordChips } from "../needs/OneList";
import {
  NEED_WORD,
  type NeedWord,
  wordChips,
  type ListRepo,
  type OneList,
  repoPart,
} from "../needs/oneList.logic";
import { MeList } from "../meList/MeList";
import { usePortraitTouch } from "../touch/ipad";
import { useSketchesCounted, useWaitingCount } from "../meList/waitingCount";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";
import { askOfNeed, type MeCard, openCardKey } from "../meList/meList.logic";
import { useMeView } from "../meList/useMeView";
import { useRepoItemsLinks } from "../repoItems/useRepoItemsLinks";
import { useFleetChats } from "../sidebar/FleetSidebar";
import {
  AgentsWorkingMeter,
  type PinnedChatInfo,
  PinnedList,
  SidebarViewSwitch,
  useSidebarView,
} from "../sidebar/SidebarViews";
import { useScreenNow } from "../useScreenNow";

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

/** The Me list in walk order (J / K and the column), and how a pick lands in the home's address. */
export function useHomeWalk(search: FleetHubSearch) {
  const { data, urgent: rows, snoozedRows, chats } = useUrgentRows();
  const navigate = useNavigate();
  const links = useRepoLinks();
  const chatOf = useChatOf();
  const asked = parseHomeOpen(search);
  const me = useMeView(rows);
  // An address from before the cards named a chat's questions together.
  const open: HomeOpen | null =
    asked?.kind === "row"
      ? { kind: "row", key: openCardKey(asked.key, me.cards) ?? asked.key }
      : asked;
  const openKey = homeOpenKey(open);
  const list = useOneList();
  const listed = cardRows([...me.cards, ...me.open], rows);
  const keys = me.view.keys;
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
    list,
    me: { cards: me.cards, rows, snoozedRows },
    listed,
    keys,
    show,
    openByKey,
  };
}

/** The Me cards as the rows the main area opens. */
function cardRows(
  cards: ReadonlyArray<MeCard>,
  rows: ReadonlyArray<UrgentRow>,
): ReadonlyArray<UrgentRow> {
  const byKey = new Map(rows.map((row) => [rowKey(row), row]));
  return cards.flatMap((card): UrgentRow[] => {
    if (card.source.kind === "need") {
      const { need } = card.source;
      return [{ kind: "need", need, red: need.urgent, at: need.at }];
    }
    const row = byKey.get(card.key);
    return row ? [row] : [];
  });
}

/** The counted cards, and what the list draws beside them. */
type MeRows = ReturnType<typeof useHomeWalk>["me"];

/**
 * Fleet fork (#11 pass 3): the desktop home. For you, Repos and Agents at work are the left panel
 * (FleetHomeColumn, #59 on every page); the pick opens here and lives in the address.
 */
export function DesktopHome(props: { readonly search: FleetHubSearch }) {
  const walk = useHomeWalk(props.search);
  const { chats, chatOf, open, openKey, listed, keys, show, list, me } = walk;
  const home = useHubHome();
  const machines = useMachines();
  const now = useScreenNow();
  const nowMs = now.getTime();
  // What was typed in the summary's Steer box; the address only says Steer is open.
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  const apps = home.repos.map((repo) => repo.app);
  const openByKey = walk.openByKey;
  // Once a row is dealt with, the next one opens (the summary after the last).
  const onDone = (key: string) => openByKey(nextAfter(keys, key), true);
  // For you lives in the left panel; with the panel closed the home draws it itself.
  const { open: sidebarOpen, overlay } = useSidebar();
  // A side list sliding over the page (iPad portrait) leaves the home its own column.
  const columnInPage = !sidebarOpen || overlay;
  // In portrait the list, or what is open from it, has the whole width, one at a time.
  const oneAtATime = usePortraitTouch() && columnInPage;

  // J / K step through For you. They replace the address so Back leaves the home's walk-through
  // in one step.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (typingIn(event)) return;
    if (event.key === "j" || event.key === "J") openByKey(stepKey(keys, openKey, 1), true);
    else if (event.key === "k" || event.key === "K") openByKey(stepKey(keys, openKey, -1), true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window key listener for J / K, removed on unmount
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
      list={list}
      me={me}
      asks={walk.data.asks}
      now={now}
      apps={apps}
      machines={machines.length}
      working={working.length}
      workingThreads={working.map((chat) => chat.threadId)}
      chatTitle={(threadId) => chatOf(threadId)?.title ?? null}
      onShow={show}
      onFirst={(key) => openByKey(key)}
      onDone={onDone}
    />
  );
  if (oneAtATime)
    return (
      <AtComputerProvider>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/30">
          {open === null ? (
            <div
              data-side-list=""
              className="flex min-h-0 flex-1 flex-col bg-background pt-(--workspace-topbar-height)"
            >
              <FleetHomeColumn />
            </div>
          ) : (
            rightPane
          )}
        </main>
      </AtComputerProvider>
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
          <div
            data-side-list=""
            className="flex w-90 max-w-1/2 shrink-0 flex-col border-e bg-background pt-(--workspace-topbar-height)"
          >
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
 * #59: the home's left column, the left panel on every page on a computer: Home with
 * New ticket, For you, Repos and Agents at work. A pick opens on the home.
 */
export function FleetHomeColumn() {
  const search = useLocation({
    select: (location) => columnSearch(location.pathname, location.search as FleetHubSearch),
  });
  const { chats, me, openKey, show, openByKey } = useHomeWalk(search);
  // New ticket opens beside the page you are on, not on the home.
  const [filing, setFiling] = useState(false);
  const machines = useMachines();
  const now = useScreenNow();
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  // The Me tab says the same number as Your turn.
  const waiting = useWaitingCount();
  return (
    <AtComputerProvider>
      <LeftHeader
        machines={machines.length}
        working={working.length}
        onNewTicket={() => setFiling(true)}
      />
      <ColumnViews
        waiting={waiting}
        me={me}
        now={now}
        openKey={openKey}
        onOpen={(key) => openByKey(key)}
        onShowRepo={(app) => show({ kind: "repo", app })}
      />
      {filing ? <NewTicketPanel onClose={() => setFiling(false)} /> : null}
    </AtComputerProvider>
  );
}

const NO_QUIET: ReadonlySet<string> = new Set();

/** The column: one switch, Me | Pinned | Repos, remembered. */
function ColumnViews(props: {
  /** The one list's number. */
  readonly waiting: number;
  readonly me: MeRows;
  readonly now: Date;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
  readonly onShowRepo: (app: string) => void;
}) {
  const { now } = props;
  const [view, setView] = useSidebarView();
  // The phone's drawer is this column too; its cards are the phone's.
  const phone = usePhonePanel();
  const home = useHubHome();
  const openChat = useOpenChat();
  const { chats, byKey } = useFleetChats(NO_QUIET);
  const crew = useItemsHome();
  const agents = agentsAtWork(home.repos, now.getTime(), crew).reduce(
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
        needsCount={props.waiting}
        className="mx-3 mt-2"
      />
      <div
        id={FOR_YOU_LIST_ID}
        // Padding at the top would hold the Me list's pinned lines below it, cards showing above.
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-inherit px-3 pb-3 scrollbar-gutter-both *:first:mt-3"
      >
        {view === "needs" ? (
          <>
            <MeList
              computer={!phone}
              rows={props.me.rows}
              snoozedRows={props.me.snoozedRows}
              openKey={props.openKey}
              onOpenLarge={props.onOpen}
            />
            <AgentsWorkingMeter count={agents}>
              <AgentsAtWork repos={home.repos} nowMs={now.getTime()} now={now} crew={crew} />
            </AgentsWorkingMeter>
            <EverythingElse now={now} />
          </>
        ) : view === "pinned" ? (
          <PinnedList chats={pinned} onOpen={(ref) => openChat(ref.threadId, ref.environmentId)} />
        ) : (
          <ReposView repos={home.repos} now={now} onShowRepo={props.onShowRepo} />
        )}
      </div>
    </>
  );
}

/** The Repos view: one repo's agent cards, or every repo, one line each. */
function ReposView(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly now: Date;
  readonly onShowRepo: (app: string) => void;
}) {
  const list = (
    <ReposList repos={props.repos} nowMs={props.now.getTime()} onOpen={props.onShowRepo} />
  );
  return <RepoAgentPanel repos={props.repos} onOpenRepo={props.onShowRepo} allRepos={list} />;
}

/** The column's top: Home, how many machines and chats, and the few things to start. */
function LeftHeader(props: {
  readonly machines: number;
  readonly working: number;
  readonly onNewTicket: () => void;
}) {
  // One New ticket: the top bar's +.
  const oneTicket = useReleaseFlag(ONE_COUNT_FLAG);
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
      {/* The phone's home has its own New ticket button; the drawer leaves it there. */}
      {oneTicket ? null : (
        <TipButton
          size="icon-sm"
          variant="ghost"
          label="New ticket"
          onClick={props.onNewTicket}
          className="in-data-[fleet-touch]:hidden"
        >
          <PlusIcon />
        </TipButton>
      )}
    </div>
  );
}

/** The right of the home: what is open, or the summary. */
function RightPane(props: {
  readonly open: HomeOpen | null;
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly rows: ReadonlyArray<UrgentRow>;
  readonly list: OneList;
  readonly me: MeRows;
  readonly asks: ReturnType<typeof useHomeWalk>["data"]["asks"];
  readonly now: Date;
  readonly apps: ReadonlyArray<string>;
  readonly machines: number;
  readonly working: number;
  readonly workingThreads: ReadonlyArray<string>;
  readonly chatTitle: (threadId: string) => string | null;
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
        list={props.list}
        cards={props.me.cards}
        machines={props.machines}
        working={props.working}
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
        <NewTicketPanel onClose={() => setFiling(false)} />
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
        <div className="w-full max-w-3xl">
          <SteerInline
            target={{ app: open.app, text: "" }}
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
  // A question opens on the answer screen (1-9 picks, Enter sends), one at a time.
  const ask = row.kind === "need" ? askOfNeed(props.asks, row.need) : null;
  if (ask)
    return (
      <AnswerRun
        key={open.key}
        title={needSourceText(ask)}
        asks={[ask]}
        onBack={null}
        desktop
        end={closeButton}
        onDone={done}
      />
    );
  return (
    <Pane title={row.kind === "hotfix" ? "Hot fix" : "For you"} end={closeButton}>
      <InlinePanelProvider>
        <div className="w-full max-w-3xl">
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

const WORD_TEXT: Record<NeedWord, string> = {
  fix: "text-destructive",
  approve: "text-warning-foreground",
  answer: "text-guest-foreground",
  test: "text-info-foreground",
};

/** The summary's tiles on the one list: one per word with something, opening its first row. */
function wordTiles(list: OneList, cards: ReadonlyArray<MeCard>, sketches: number) {
  const firstOf = (word: NeedWord) => cards.find((card) => card.word === word)?.key ?? null;
  return wordChips(list.words).map((chip) => ({
    label: NEED_WORD[chip.word],
    count: chip.word === "test" ? chip.n + sketches : chip.n,
    tone: WORD_TEXT[chip.word],
    first: chip.word === "test" ? null : firstOf(chip.word),
  }));
}

/** Nothing picked: what is waiting by kind, and how to walk through it. */
function HomeSummary(props: {
  /** The one list: its number and one tile per word. */
  readonly list: OneList;
  readonly cards: ReadonlyArray<MeCard>;
  readonly machines: number;
  readonly working: number;
  readonly onNewTicket: () => void;
  readonly onFirst: (key: string) => void;
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpenRepo: (app: string) => void;
}) {
  const waiting = useWaitingCount();
  const sketches = useSketchesCounted();
  // Your turn on the left is the one list: no count tiles or second New ticket here.
  const oneCount = useReleaseFlag(ONE_COUNT_FLAG);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-semibold">
            {waiting === 0 ? "Nothing is waiting on you" : `${waiting} waiting on you`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {props.working} chat{props.working === 1 ? "" : "s"} working on {props.machines} machine
            {props.machines === 1 ? "" : "s"}. Pick something on the left
            <span className="ipad:hidden">, or press J to start at the top</span>.
          </p>
        </div>
        {oneCount ? null : (
          <div className="grid grid-cols-4 gap-3">
            {wordTiles(props.list, props.cards, sketches).map((tile) => (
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
        )}
        <div
          className={cn("grid gap-3", !oneCount && "md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]")}
        >
          {oneCount ? null : (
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
          )}
          <DeveloperAgents repos={props.repos} nowMs={props.nowMs} onOpenRepo={props.onOpenRepo} />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground ipad:hidden">
          <span>
            <kbd className="rounded border px-1">J</kbd> /{" "}
            <kbd className="rounded border px-1">K</kbd> next and previous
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
  // each repo's Work Items page, one click from here (behind its flag).
  const itemsPage = useRepoItemsLinks();
  const oneStatus = useReleaseFlag(ONE_AGENT_STATUS_FLAG);
  const list = useOneList();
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
              {DEV_ROLES.map((role) => {
                const agent = repo.roster.find((entry) => entry.role === role);
                if (!agent) return null;
                const chat = agentChat(agent, props.nowMs);
                const look = agentLook(agent, props.nowMs);
                const one = oneStatus
                  ? repoAgentStatus(agent, props.nowMs, agentAsks(list, repo.app, role))
                  : null;
                const line = one ? agentStatusLine(one, chat?.on) : agentLine(agent, props.nowMs);
                return (
                  <Tip
                    key={role}
                    tip={`${roleShort(role)}: ${line}${chat ? "" : " (opens the repo)"}`}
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
                          one
                            ? AGENT_STATUS_DOT[one]
                            : look === "waiting"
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

/**
 * #11 pass 2: Everything else at the foot of For you: Finished, not opened, a real list when
 * opened; a finished chat opens. (The Me list has its own snoozed pop-up.)
 */
function EverythingElse(props: { readonly now: Date }) {
  const { nowEntries, byKey } = useUrgentRows();
  const openChat = useOpenChat();
  const [open, setOpen] = useState(false);
  const finished = nowEntries.flatMap((entry) =>
    entry.kind === "chat" && entry.reason === "finished" ? [entry] : [],
  );
  if (finished.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Everything else
      </h3>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cn(
            "flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs hover:bg-muted/60 in-data-[fleet-touch]:min-h-10 in-data-[fleet-touch]:text-sm",
            open ? "bg-muted text-foreground" : "text-muted-foreground",
          )}
        >
          Finished, not opened {finished.length}
          <ChevronDownIcon className={cn("size-3 transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open ? (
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

/**
 * Every repo, always, one line each, in the hub's one order (A to Z until Rigo drags them), so a
 * row never moves by itself under the pointer; a repo opens its page on the right.
 */
function ReposList(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpen: (app: string) => void;
}) {
  // One number and the four words from the one list, the same as Me and the repo page.
  const list = useOneList();
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-sm font-semibold">Repos</h2>
      {props.repos.length === 0 ? (
        <Empty>Loading the repos…</Empty>
      ) : (
        <RepoOrderList
          apps={props.repos.map((repo) => repo.app)}
          label="Repos"
          renderRow={(app, handle) => (
            <div className="flex items-center">
              {handle}
              <RepoRow
                repo={props.repos.find((repo) => repo.app === app)!}
                part={repoPart(list, app)}
                nowMs={props.nowMs}
                onOpen={() => props.onOpen(app)}
              />
            </div>
          )}
        />
      )}
    </section>
  );
}

/** One repo: its name, what waits on Rigo there, and a dot per agent. */
function RepoRow(props: {
  readonly repo: HomeRepo;
  /** Its part of the one list. */
  readonly part: ListRepo;
  readonly nowMs: number;
  readonly onOpen: () => void;
}) {
  const { repo } = props;
  const oneStatus = useReleaseFlag(ONE_AGENT_STATUS_FLAG);
  // The sidebar's Repos view has no logos (Rigo's note on the sidebar card).
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-muted/60 in-data-[fleet-touch]:min-h-12"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{repo.app}</span>
          <span aria-hidden className="flex shrink-0 gap-0.5">
            {repo.roster.map((agent) => (
              <span
                key={agent.role}
                className={cn(
                  "size-1.5 rounded-full",
                  oneStatus
                    ? AGENT_STATUS_DOT[
                        repoAgentStatus(agent, props.nowMs, agentAsksIn(props.part, agent.role))
                      ]
                    : LOOK_DOT[agentLook(agent, props.nowMs)],
                )}
              />
            ))}
          </span>
        </span>
        <WordChips words={props.part.words} total={props.part.total} />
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
  /** The hub's per-chat crew, to list helpers running now. */
  readonly crew: ItemsHomeView | null;
}) {
  const openChat = useOpenChat();
  const machineOf = useMachineOf();
  const groups = agentsAtWork(props.repos, props.nowMs, props.crew);
  // How long since the chat did something, not since its machine last reported.
  const ago = (at: string | null) => (at ? timeAgo(at, props.now) : null);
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
                  className="flex w-full cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-muted max-md:min-h-11 max-md:items-center"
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
                      {agent.role === "helper" ? agent.name : roleShort(agent.role)} · {agent.on}
                    </span>
                    <span className="block truncate text-2xs">
                      {[
                        onMachine(machineOf(agent.environmentId, agent.machine, agent.threadId)),
                        agent.waiting ? "waiting on you" : ago(agent.activeAt),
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
