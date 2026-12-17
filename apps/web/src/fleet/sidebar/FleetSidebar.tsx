import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, ChevronRightIcon, MonitorIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  resolveThreadLastVisitedAt,
} from "~/components/Sidebar.logic";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";

import { buildByRepo, type FleetChat } from "./fleetSidebar.logic";
import { FLEET_GROUP_NAMES as GROUP_NAMES, useHubSidebar } from "./fleetSidebarData";
import { useOnHub } from "../onHub";
import { showHomeChats, usePhonePanel } from "../desktopHome/homeSidebar";
import { useHubHome } from "../phoneRepos/phoneReposData";
import { clearReminder, needLink, reminderLink, reminderTag, useNeeds } from "../needs/needsData";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { useRepoLinks } from "../useRepoLinks";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { RepoAgentPanel } from "./RepoAgentCards";
import { RepoOrderList } from "./RepoOrderList";
import { useOneList, WordChips } from "../needs/OneList";
import { NEED_WORD, type OneList, repoPart } from "../needs/oneList.logic";
import { PinnedList, type PinnedChatInfo, SidebarViewSwitch, useSidebarView } from "./SidebarViews";

/**
 * Fleet fork: the sidebar's Now and By repo views. T3's own list stays as All; this only decides
 * which chats show and where, and the sidebar draws each one with its own row (`renderThread`).
 */
const FleetSidebarView = Schema.Literals(["now", "repos", "all"]);
type FleetSidebarView = typeof FleetSidebarView.Type;

const VIEW_KEY = "t3-fleet:sidebar-view";
const COLLAPSED_KEY = "t3-fleet:sidebar-collapsed-repos";
const Collapsed = Schema.Array(Schema.String);

/** Which view the sidebar shows, and whether the fleet views apply (T3 opened from the hub). */
export function useFleetSidebarView() {
  const [stored, setStored] = useLocalStorage<FleetSidebarView, FleetSidebarView>(
    VIEW_KEY,
    "now",
    FleetSidebarView,
  );
  const [picked, setPicked] = useSidebarView();
  const onHub = useOnHub();
  const phonePanel = usePhonePanel();
  // The tabs are Me | Pinned | Repos (the one choice the computer's column remembers too);
  // T3's full list stays reachable from the footer's All chats.
  const view: FleetDrawerView = stored === "all" ? "all" : picked === "needs" ? "now" : picked;
  const setView = (next: FleetDrawerView) => {
    if (next === "all") return setStored(next);
    // On the phone a view tab (or the Repos tab) brings the side panel back after All chats.
    if (phonePanel) showHomeChats(false);
    setStored("now");
    setPicked(next === "now" ? "needs" : next);
  };
  return { view: onHub ? view : "all", setView, onHub } as const;
}
type FleetDrawerView = FleetSidebarView | "pinned";

export function useFleetChats(quietKeys: ReadonlySet<string>): {
  chats: FleetChat[];
  byKey: Map<string, EnvironmentThreadShell>;
} {
  const threads = useQuietThreadShells();
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const chats: FleetChat[] = [];
  const byKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of threads) {
    if (thread.archivedAt) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisits[key]);
    const status = resolveSidebarRowStatus({ ...thread, lastVisitedAt });
    const asking = status === "approval" || status === "input" || status === "request";
    if (thread.lineage?.parentThreadId && !asking) continue;
    byKey.set(key, thread);
    chats.push({
      key,
      environmentId: thread.environmentId,
      threadId: thread.id,
      status,
      unread: hasUnseenCompletion({ ...thread, lastVisitedAt }),
      quiet: quietKeys.has(key),
      at: thread.updatedAt,
    });
  }
  return { chats, byKey };
}

export function FleetSidebarTabs({
  view,
  onChange,
}: {
  view: FleetDrawerView;
  onChange: (view: FleetDrawerView) => void;
  quietKeys: ReadonlySet<string>;
}) {
  // Me's number is the one list's (test cards too).
  const nowCount = useOneList().total;
  return (
    <SidebarViewSwitch
      view={view === "now" || view === "all" ? "needs" : view}
      onChange={(next) => onChange(next === "needs" ? "now" : next)}
      needsCount={nowCount}
      className="mx-2 mb-1"
    />
  );
}

function Caption({ children }: { children: ReactNode }) {
  return (
    <div className="truncate px-2 pt-2 pb-0.5 text-2xs text-sidebar-muted-foreground">
      {children}
    </div>
  );
}

export function FleetSidebarList({
  view,
  renderThread,
  quietKeys,
  onOpenThread,
}: {
  /** Opens a pinned chat. */
  onOpenThread?: (ref: { environmentId: string; threadId: string }) => void;
  view: "now" | "repos" | "pinned";
  renderThread: (thread: EnvironmentThreadShell) => ReactNode;
  /** Chats T3 has settled or snoozed. */
  quietKeys: ReadonlySet<string>;
}) {
  const { chats, byKey } = useFleetChats(quietKeys);
  const hub = useHubSidebar();
  const { repos: homeRepos, ordered } = useHubHome();
  const repoApps = homeRepos.map((repo) => repo.app);
  const { reminders = [] } = useNeeds();
  const list = useOneList();
  const [collapsed, setCollapsed] = useLocalStorage<readonly string[], readonly string[]>(
    COLLAPSED_KEY,
    [],
    Collapsed,
  );
  const [openDone, setOpenDone] = useLocalStorage<readonly string[], readonly string[]>(
    `${COLLAPSED_KEY}:done`,
    [],
    Collapsed,
  );
  const links = useRepoLinks();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  // On the phone a pick closes the drawer, as the tab bar's Home and Answer do.
  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false);
  };
  const openRepoPage = (app: string, ticket?: string) => {
    closeDrawer();
    links.open(app, ticket);
  };
  const toggleFold = (app: string) =>
    setCollapsed((list) => (list.includes(app) ? list.filter((a) => a !== app) : [...list, app]));
  const row = (chat: FleetChat) => {
    const thread = byKey.get(chat.key);
    return thread ? <li key={chat.key}>{renderThread(thread)}</li> : null;
  };

  if (view === "pinned") {
    const pinned = new Map<string, PinnedChatInfo>();
    for (const chat of chats) {
      const thread = byKey.get(chat.key);
      if (thread) pinned.set(chat.key, { thread, status: chat.status, unread: chat.unread });
    }
    return (
      <div className="px-2">
        <PinnedList
          chats={pinned}
          onOpen={(ref) => {
            closeDrawer();
            onOpenThread?.(ref);
          }}
        />
      </div>
    );
  }

  if (view === "now") {
    // #8: what Rigo asked his phone to remind him of once he's at a computer.
    const remindersSection =
      reminders.length === 0 ? null : (
        <section>
          <Caption>
            <span className="inline-flex items-center gap-1">
              <MonitorIcon className="size-3" /> At your computer ({reminders.length})
            </span>
          </Caption>
          <ul className="flex flex-col gap-px">
            {reminders.map((reminder) => {
              const thread = [...byKey.values()].find(
                (shell) =>
                  shell.id === reminder.threadId &&
                  (reminder.environmentId === null ||
                    shell.environmentId === reminder.environmentId),
              );
              return (
                <li key={reminder.key}>
                  {thread ? renderThread(thread) : null}
                  <div className="-mt-0.5 flex items-center gap-1 px-2 pb-1 text-2xs text-info-foreground">
                    <span className="min-w-0 flex-1 truncate">
                      {reminderTag(reminder)}
                      {reminder.number !== null ? ` · #${reminder.number}` : ""} · {reminder.text}
                      {thread ? "" : ` · ${reminder.chat ?? reminder.app ?? reminder.title}`}
                    </span>
                    <span className="contents" onClickCapture={closeDrawer}>
                      <OpenNeedLink look="text" link={reminderLink(reminder)} />
                    </span>
                    <button
                      type="button"
                      aria-label="Clear this reminder"
                      onClick={() => void clearReminder(reminder.key).catch(() => undefined)}
                      className="shrink-0 cursor-pointer rounded p-0.5 text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      );
    // Me is the one list, by repo then agent, and nothing else counts.
    return (
      <div className="flex flex-col px-2" aria-label="Waiting on you">
        <SidebarOneList list={list} onPicked={closeDrawer} />
        {remindersSection}
      </div>
    );
  }

  const sections = buildByRepo(chats, hub, repoApps, ordered);
  const byRepo = (
    <RepoOrderList
      apps={sections.map((section) => section.app)}
      label="Chats by repo"
      className="gap-1"
      renderRow={(app, handle) => {
        const section = sections.find((entry) => entry.app === app)!;
        const isCollapsed = collapsed.includes(section.app);
        const doneOpen = openDone.includes(section.app);
        const empty = section.groups.length === 0 && section.done.length === 0;
        return (
          <section>
            {/* The repo's name opens its page; the chevron folds. Nothing is hover-only. */}
            <div className="flex items-center gap-0.5 rounded-md hover:bg-sidebar-row-hover">
              {handle}
              <button
                type="button"
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? `Show ${section.app}'s chats` : `Fold ${section.app}`}
                disabled={empty}
                onClick={() => toggleFold(section.app)}
                className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground hover:text-sidebar-foreground disabled:cursor-default"
              >
                {empty ? null : isCollapsed ? (
                  <ChevronRightIcon className="size-3.5" />
                ) : (
                  <ChevronDownIcon className="size-3.5" />
                )}
              </button>
              <button
                type="button"
                aria-label={`Open ${section.app}'s repo page`}
                onClick={() => openRepoPage(section.app)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1.5 pe-1.5 text-left text-sm font-medium"
              >
                <span className={cn("truncate", empty && "text-sidebar-muted-foreground")}>
                  {section.app}
                </span>
                <WordChips
                  words={repoPart(list, section.app).words}
                  total={repoPart(list, section.app).total}
                />
              </button>
            </div>
            {isCollapsed || empty ? null : (
              <div className="ml-3 border-l border-sidebar-border pl-1">
                {section.groups.map((group) => (
                  <div key={group.group}>
                    <Caption>{GROUP_NAMES[group.group]}</Caption>
                    <ul className="flex flex-col gap-px">
                      {group.chats.map(({ chat, label }) => (
                        <li key={chat.key}>
                          {byKey.get(chat.key) ? renderThread(byKey.get(chat.key)!) : null}
                          {label ? (
                            <div className="-mt-0.5 truncate px-2 pb-1 text-2xs text-sidebar-muted-foreground">
                              {label}
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {section.done.length > 0 ? (
                  <>
                    <button
                      type="button"
                      aria-expanded={doneOpen}
                      onClick={() =>
                        setOpenDone((list) =>
                          list.includes(section.app)
                            ? list.filter((a) => a !== section.app)
                            : [...list, section.app],
                        )
                      }
                      className="flex cursor-pointer items-center gap-1 px-2 pt-2 pb-0.5 text-2xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
                    >
                      {doneOpen ? (
                        <ChevronDownIcon className="size-3" />
                      ) : (
                        <ChevronRightIcon className="size-3" />
                      )}
                      Done ({section.done.length})
                    </button>
                    {doneOpen ? (
                      <ul className="flex flex-col gap-px">{section.done.map(row)}</ul>
                    ) : null}
                  </>
                ) : null}
              </div>
            )}
          </section>
        );
      }}
    />
  );
  return (
    <div className="px-2">
      <RepoAgentPanel
        repos={homeRepos}
        onOpenRepo={(app) => openRepoPage(app)}
        onPicked={closeDrawer}
        allRepos={byRepo}
      />
    </div>
  );
}

/** Me in the side panel and the phone's drawer: the one list, by repo then agent. */
function SidebarOneList(props: { readonly list: OneList; readonly onPicked: () => void }) {
  const { list } = props;
  if (list.total === 0)
    return (
      <p className="px-2 py-8 text-center text-xs text-sidebar-muted-foreground">
        Nothing needs you right now.
      </p>
    );
  return (
    <>
      <Caption>
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Waiting on you ({list.total})
          <WordChips words={list.words} total={list.total} noNumber />
        </span>
      </Caption>
      {list.repos.map((repo) => (
        <section key={repo.app ?? "none"} className="flex flex-col pt-1.5">
          <div className="flex items-center gap-1.5 px-2 text-sm font-medium">
            <span className="min-w-0 truncate">{repo.app ?? "No repo yet"}</span>
            <WordChips words={repo.words} total={repo.total} />
          </div>
          {repo.groups.map((group) => (
            <div key={group.key} className="ml-3 border-l border-sidebar-border pl-1">
              <div className="flex items-center gap-1.5 px-2 pt-1 text-2xs text-sidebar-muted-foreground">
                <span className="min-w-0 truncate">
                  {group.kind === "ticket" ? `Ticket: ${group.label}` : group.label}
                </span>
                <WordChips words={group.words} total={group.total} noNumber />
              </div>
              <ul className="flex flex-col">
                {group.entries.map((entry) => (
                  <li key={entry.key} className="px-2 py-0.5 text-xs leading-snug">
                    <div className="flex items-start gap-1.5">
                      <span
                        className={cn(
                          "shrink-0 font-semibold",
                          entry.word === "fix"
                            ? "text-destructive"
                            : entry.word === "approve"
                              ? "text-warning-foreground"
                              : entry.word === "answer"
                                ? "text-guest-foreground"
                                : "text-info-foreground",
                        )}
                      >
                        {NEED_WORD[entry.word]}
                      </span>
                      <span className="line-clamp-2 min-w-0 flex-1">
                        {entry.count > 1 ? `${entry.count} checks · ` : ""}
                        {entry.text}
                      </span>
                    </div>
                    <span className="contents" onClickCapture={props.onPicked}>
                      <OpenNeedLink
                        look="text"
                        link={needLink({
                          threadId: entry.threadId,
                          environmentId:
                            entry.need?.environmentId ?? entry.test?.environmentId ?? null,
                          item: entry.need?.item ?? entry.test?.item ?? null,
                        })}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
