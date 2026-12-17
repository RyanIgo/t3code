import { useLocation, useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import type { FleetHubSearch } from "../FleetHubPage";
import { useMachines } from "../machines/MachineHealth";
import {
  NEED_TYPE_LABEL,
  type NeedType,
  needSourceText,
  refreshNeeds,
  snooze,
} from "../needs/needsData";
import { NeedSheetContent } from "../phoneNow/NeedSheet";
import { AnswerRun } from "../phoneNow/PhoneAnswerPage";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { InlinePanelProvider } from "../phoneNow/panelTitle";
import { onMachine, type UrgentRow } from "../phoneNow/phoneNowData";
import {
  AtComputerProvider,
  failToast,
  useChatOf,
  useMachineOf,
  useOpenChat,
} from "../phoneNow/phoneParts";
import { useUrgentRows } from "../phoneNow/urgentRows";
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
  rowKey,
  stepKey,
} from "./desktopHomeData";
import { DesktopRepoPage } from "./DesktopRepoPage";
import { HomeItems } from "./ChatItemsPane";
import { LOOK_DOT, PaneHeader } from "./desktopParts";
import { FOR_YOU_LIST_ID, usePhonePanel } from "./homeSidebar";
import { Tip, TipButton } from "../TipButton";
import { SteerInline } from "./SteerPanel";
import { useRepoLinks } from "../useRepoLinks";
import { columnSearch, historyFor } from "../navRules";
import { useSidebar } from "~/components/ui/sidebar";
import { linkClick } from "../fleetLinks";
import { type ItemsHomeView, useItemsHome } from "../home/itemsHomeData";
import { RepoAgentPanel } from "../sidebar/RepoAgentCards";
import { useOneList, WordChips } from "../needs/OneList";
import {
  NEED_WORD,
  type NeedWord,
  wordChips,
  type ListRepo,
  listRows,
  type OneList,
  repoPart,
  type RowsRepo,
  rowsOrder,
} from "../needs/oneList.logic";
import { MeList } from "../meList/MeList";
import { askOfNeed, ME_LIST_FLAG, type MeCard, openCardKey } from "../meList/meList.logic";
import { useMeView } from "../meList/useMeView";
import { useReleaseFlag } from "../releaseFlags";
import { useRepoItemsLinks } from "../repoItems/useRepoItemsLinks";
import { useFleetChats } from "../sidebar/FleetSidebar";
import {
  AgentsWorkingMeter,
  NeedIconRows,
  type PinnedChatInfo,
  PinnedList,
  ReviewLines,
  SidebarViewSwitch,
  useSidebarView,
} from "../sidebar/SidebarViews";
import { useScreenNow } from "../useScreenNow";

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
  const { data: read, urgent: rows, snoozedRows, chats } = useUrgentRows();
  // Test cards wait in the review queue (For your review), not in Needs you.
  const data = { ...read, toTest: [] };
  const navigate = useNavigate();
  const links = useRepoLinks();
  const chatOf = useChatOf();
  const asked = parseHomeOpen(search);
  const meList = useReleaseFlag(ME_LIST_FLAG);
  const me = useMeView(rows);
  // An address from before the cards named a chat's questions together.
  const open: HomeOpen | null =
    meList && asked?.kind === "row"
      ? { kind: "row", key: openCardKey(asked.key, me.cards) ?? asked.key }
      : asked;
  const openKey = homeOpenKey(open);
  const walked = homeWalk(
    rows,
    data.toTest,
    data.typeOrder ? { order: data.typeOrder, firstRoles: data.firstRoles ?? [] } : null,
  );
  // Me reads the hub's list by repo, then agent, and J / K walk it so.
  const list = useOneList();
  const byRepo = meLayout(list, walked.listed);
  const { groups, testsInOrder } = walked;
  const listed = meList ? cardRows([...me.cards, ...me.open], rows) : byRepo.rows;
  const keys = meList ? me.view.keys : byRepo.keys;
  const total = keys.length;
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
    list: byRepo ? { list, laid: byRepo.laid } : null,
    me: meList ? { cards: me.cards, rows, snoozedRows } : null,
    listed,
    testsInOrder,
    keys,
    total,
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

/** With the Me cards on: the counted cards, and what the list draws beside them. */
type MeRows = ReturnType<typeof useHomeWalk>["me"];

/**
 * Fleet fork (#11 pass 3): the desktop home. For you, Repos and Agents at work are the left panel
 * (FleetHomeColumn, #59 on every page); the pick opens here and lives in the address.
 */
export function DesktopHome(props: { readonly search: FleetHubSearch }) {
  const walk = useHomeWalk(props.search);
  const { chats, chatOf, open, openKey, groups, listed, keys, show, list, me } = walk;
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
  const { open: sidebarOpen } = useSidebar();
  const columnInPage = !sidebarOpen;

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
      groups={groups}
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
            className={cn(
              "flex shrink-0 flex-col border-e bg-background pt-(--workspace-topbar-height)",
              me ? "w-90 max-w-1/2" : "w-80",
            )}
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
  const { chats, groups, list, me, openKey, show, openByKey } = useHomeWalk(search);
  // New ticket opens beside the page you are on, not on the home.
  const [filing, setFiling] = useState(false);
  const machines = useMachines();
  const now = useScreenNow();
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  return (
    <AtComputerProvider>
      <LeftHeader
        machines={machines.length}
        working={working.length}
        onNewTicket={() => setFiling(true)}
      />
      <ColumnViews
        groups={groups}
        list={list}
        me={me}
        now={now}
        openKey={openKey}
        onOpen={(key) => openByKey(key)}
        onShowRepo={(app) => show({ kind: "repo", app })}
      />
      {filing ? <PhoneNewTicket panel onClose={() => setFiling(false)} /> : null}
    </AtComputerProvider>
  );
}

const NO_QUIET: ReadonlySet<string> = new Set();

interface MeRepoList {
  readonly list: OneList;
  readonly laid: ReadonlyArray<RowsRepo<UrgentRow>>;
}

/**
 * For you's rows laid out on the one list. A question the phone can answer sits in its
 * chat's row of questions; anything only a machine reports (no hub entry) isn't on it.
 */
function meLayout(list: OneList, rows: ReadonlyArray<UrgentRow>) {
  const byKey = new Map(rows.map((row) => [rowKey(row), row]));
  const laid = listRows(list, (entry) => {
    if (!entry.need) return null;
    for (const key of [`need:${entry.need.id}`, `asks:${entry.threadId}`]) {
      const row = byKey.get(key);
      if (row) return { key, row };
    }
    return null;
  });
  const keys = rowsOrder(laid);
  return { laid, keys, rows: keys.flatMap((key) => byKey.get(key) ?? []) };
}

/** Me, by repo then agent (a ticket by its name, a helper under its dev thread). */
function MeByRepo(props: {
  readonly list: MeRepoList;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
}) {
  const { list, laid } = props.list;
  return (
    <section className="flex flex-col gap-2" aria-label="Waiting on you">
      <h3 className="flex flex-wrap items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Waiting on you · {list.total}
        <WordChips words={list.words} total={list.total} noNumber className="normal-case" />
      </h3>
      {list.total === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">Nothing needs you right now.</p>
      ) : null}
      {laid.map(({ repo, groups }) => (
        <div key={repo.app ?? "none"} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5 px-1 text-sm font-semibold">
            <span className="min-w-0 truncate">{repo.app ?? "No repo yet"}</span>
            <WordChips words={repo.words} total={repo.total} />
          </div>
          {groups.map(({ group, rows }) => (
            <div key={group.key} className="flex flex-col">
              <div className="flex items-center gap-1.5 ps-3 pe-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {group.kind === "ticket" ? `Ticket: ${group.label}` : group.label}
                </span>
                <WordChips words={group.words} total={group.total} noNumber />
              </div>
              <div className="ps-2">
                <NeedIconRows rows={rows} openKey={props.openKey} onOpen={props.onOpen} hideEmpty />
              </div>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

/** The column: one switch, Me | Pinned | Repos, remembered. */
function ColumnViews(props: {
  readonly groups: ReturnType<typeof homeWalk>["groups"];
  /** The one list, by repo then agent; null with its flag off. */
  readonly list: MeRepoList | null;
  readonly me: MeRows;
  readonly now: Date;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
  readonly onShowRepo: (app: string) => void;
}) {
  const { groups, now } = props;
  const [view, setView] = useSidebarView();
  // The phone's drawer is this column too; its cards are the phone's.
  const phone = usePhonePanel();
  const home = useHubHome();
  const openChat = useOpenChat();
  const { chats, byKey } = useFleetChats(NO_QUIET);
  const rows = (
    groups.typed
      ? groups.typed.flatMap((group) => group.rows)
      : [...groups.urgent, ...groups.answers]
  ).map((row) => ({ key: rowKey(row), row }));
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
        needsCount={props.list ? props.list.list.total : rows.length}
        className="mx-3 mt-2"
      />
      <div
        id={FOR_YOU_LIST_ID}
        // Padding at the top would hold the Me list's pinned lines below it, cards showing above.
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-inherit px-3 pb-3 scrollbar-gutter-both *:first:mt-3"
      >
        {view === "needs" ? (
          <>
            {props.me ? (
              <MeList
                computer={!phone}
                rows={props.me.rows}
                snoozedRows={props.me.snoozedRows}
                openKey={props.openKey}
                onOpenLarge={props.onOpen}
              />
            ) : props.list ? (
              <MeByRepo list={props.list} openKey={props.openKey} onOpen={props.onOpen} />
            ) : (
              <section className="flex flex-col gap-0.5">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Needs you · {rows.length}
                </h3>
                <NeedIconRows rows={rows} openKey={props.openKey} onOpen={props.onOpen} />
              </section>
            )}
            <ReviewLines />
            <AgentsWorkingMeter count={agents}>
              <AgentsAtWork repos={home.repos} nowMs={now.getTime()} now={now} crew={crew} />
            </AgentsWorkingMeter>
            <EverythingElse now={now} snoozedAbove={props.me !== null} />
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
      <TipButton
        size="icon-sm"
        variant="ghost"
        label="New ticket"
        onClick={props.onNewTicket}
        className="in-data-[fleet-touch]:hidden"
      >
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
  readonly list: MeRepoList | null;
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
        groups={props.groups}
        list={props.list}
        me={props.me}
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
  // A question opens on the answer screen (1-9 picks, Enter sends), one at a time.
  const ask = props.me && row.kind === "need" ? askOfNeed(props.asks, row.need) : null;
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
function wordTiles(me: MeRepoList, cards: ReadonlyArray<MeCard> | null) {
  const firstOf = (word: NeedWord) => {
    if (cards) return cards.find((card) => card.word === word)?.key ?? null;
    for (const { groups } of me.laid)
      for (const { group, rows } of groups)
        if (group.words[word] > 0 && rows[0]) return rows[0].key;
    return null;
  };
  return wordChips(me.list.words).map((chip) => ({
    label: NEED_WORD[chip.word],
    count: chip.n,
    tone: WORD_TEXT[chip.word],
    first: chip.word === "test" ? null : firstOf(chip.word),
  }));
}

/** Nothing picked: what is waiting by kind, and how to walk through it. */
function HomeSummary(props: {
  readonly groups: ReturnType<typeof homeWalk>["groups"];
  /** With the one list on: its number and one tile per word. */
  readonly list: MeRepoList | null;
  readonly me: MeRows;
  readonly machines: number;
  readonly working: number;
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
  ];
  // Needs you types on: one tile per type that has something.
  const typedTiles = props.groups.typed?.map((group) => ({
    label: NEED_TYPE_LABEL[group.type],
    count: group.count,
    tone: GROUP_TONE_TEXT[group.type],
    first: group.rows[0] ? rowKey(group.rows[0]) : null,
  }));
  const listTiles = props.list ? wordTiles(props.list, props.me?.cards ?? null) : null;
  // Test cards live in For your review, so the summary has no Ready to test tile.
  const shownTiles = listTiles ?? typedTiles ?? tiles;
  const waiting = props.list
    ? props.list.list.total
    : typedTiles
      ? typedTiles.reduce((sum, tile) => sum + tile.count, 0)
      : urgent.length + answers.length;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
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
        <div className={cn("grid gap-3", listTiles ? "grid-cols-4" : "grid-cols-3")}>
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

/**
 * #11 pass 2: Everything else at the foot of For you. Snoozed and Finished, not opened, each a
 * real list when opened: a snoozed row comes back with Un-snooze, a finished chat opens.
 */
function EverythingElse(props: {
  readonly now: Date;
  /** The Me list has its own snoozed pop-up. */
  readonly snoozedAbove: boolean;
}) {
  const { data, snoozedRows, nowEntries, byKey } = useUrgentRows();
  const openChat = useOpenChat();
  const [open, setOpen] = useState<"snoozed" | "finished" | null>(null);
  const snoozedTickets = data.snoozedTickets ?? [];
  const finished = nowEntries.flatMap((entry) =>
    entry.kind === "chat" && entry.reason === "finished" ? [entry] : [],
  );
  const snoozedCount = props.snoozedAbove
    ? 0
    : data.snoozedNeeds.length + snoozedTickets.length + snoozedRows.length;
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
                "flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs hover:bg-muted/60 in-data-[fleet-touch]:min-h-10 in-data-[fleet-touch]:text-sm",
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

const GROUP_TONE_TEXT: Record<NeedType, string> = {
  blocking: "text-destructive",
  question: "text-guest-foreground",
  "pre-release": "text-foreground",
  "post-release": "text-foreground",
};

const FIXED_REPOS_FLAG = "fdd445b32855";

/** Repos busiest first, one line each; a repo opens its page on the right. */
function ReposList(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  readonly nowMs: number;
  readonly onOpen: (app: string) => void;
}) {
  const [showQuiet, setShowQuiet] = useState(false);
  // One number and the four words from the one list, the same as Me and the repo page.
  const list = useOneList();
  const waiting = new Map(
    props.repos.map((repo) => {
      const part = repoPart(list, repo.app);
      return [repo.app, { chips: [], total: part.total, red: part.words.fix }];
    }),
  );
  const empty = { chips: [], total: 0, red: 0 };
  // Every repo, always, in one fixed order (A to Z), so a row never moves under the pointer.
  const fixedOrder = useReleaseFlag(FIXED_REPOS_FLAG);
  const { busy, quiet } = orderRepos(
    props.repos,
    (repo) => waiting.get(repo.app) ?? empty,
    props.nowMs,
  );
  const shown = fixedOrder
    ? props.repos.toSorted((a, b) => a.app.localeCompare(b.app))
    : showQuiet
      ? [...busy, ...quiet]
      : busy;
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="flex items-baseline gap-2 text-sm font-semibold">
        Repos
        {fixedOrder ? null : (
          <span className="text-xs font-normal text-muted-foreground">busiest first</span>
        )}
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
                part={repoPart(list, repo.app)}
                nowMs={props.nowMs}
                onOpen={() => props.onOpen(repo.app)}
              />
            </li>
          ))}
        </ul>
      )}
      {!fixedOrder && quiet.length > 0 ? (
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
  /** Its part of the one list; null with the flag off. */
  readonly part: ListRepo | null;
  readonly nowMs: number;
  readonly onOpen: () => void;
}) {
  const { repo } = props;
  // The sidebar's Repos view has no logos (Rigo's note on the sidebar card).
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-muted/60 in-data-[fleet-touch]:min-h-12"
    >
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
        {props.part ? (
          <WordChips words={props.part.words} total={props.part.total} />
        ) : props.chips.length > 0 ? (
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
