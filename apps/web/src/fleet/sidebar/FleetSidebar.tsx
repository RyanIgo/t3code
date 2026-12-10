import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as Schema from "effect/Schema";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  MonitorIcon,
  XIcon,
} from "lucide-react";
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

import {
  buildByRepo,
  buildNow,
  type FleetChat,
  type NowEntry,
  type NowReason,
} from "./fleetSidebar.logic";
import { FLEET_GROUP_NAMES as GROUP_NAMES, useHubSidebar } from "./fleetSidebarData";
import { clearReminder, NEED_LABEL, needContext, needLink, useNeeds } from "../needs/needsData";
import { NeedsGroupsLine, useNeedsYouCount } from "../needs/needsCount";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { useRepoLinks } from "../useRepoLinks";
import { useNavRules } from "../navRules";
import { useSidebarMobile } from "~/components/ui/sidebar";

/**
 * Fleet fork: the sidebar's Now and By repo views. T3's own list stays as All; this only decides
 * which chats show and where, and the sidebar draws each one with its own row (`renderThread`).
 */
const FleetSidebarView = Schema.Literals(["now", "repos", "all"]);
type FleetSidebarView = typeof FleetSidebarView.Type;

const VIEW_KEY = "t3-fleet:sidebar-view";
const COLLAPSED_KEY = "t3-fleet:sidebar-collapsed-repos";
const Collapsed = Schema.Array(Schema.String);

const REASONS: Record<NowReason, string> = {
  approval: "Needs your approval",
  question: "Asks you",
  ticket: "Ticket on you",
  waiting: "Waiting on you",
  failed: "Failed",
  finished: "Finished, not opened",
};

/** Which view the sidebar shows, and whether the fleet views apply (T3 opened from the hub). */
export function useFleetSidebarView() {
  const [view, setView] = useLocalStorage<FleetSidebarView, FleetSidebarView>(
    VIEW_KEY,
    "now",
    FleetSidebarView,
  );
  const onHub = useHubSidebar() !== null;
  return { view: onHub ? view : "all", setView, onHub } as const;
}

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
  quietKeys,
}: {
  view: FleetSidebarView;
  onChange: (view: FleetSidebarView) => void;
  quietKeys: ReadonlySet<string>;
}) {
  const { chats } = useFleetChats(quietKeys);
  const hub = useHubSidebar();
  const needsList = useNeeds();
  // #95: the one Needs you number, the same as the home and the phone.
  const needsYou = useNeedsYouCount();
  const nowCount = needsYou
    ? needsYou.total
    : buildNow(chats, hub).length + needsList.needs.length + (needsList.reminders?.length ?? 0);
  // One word list: Home and Repos, as on the tab bar and the column.
  const navRules = useNavRules();
  const tab = (value: FleetSidebarView, label: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === value}
      onClick={() => onChange(value)}
      className={cn(
        "flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors",
        view === value
          ? "bg-background text-sidebar-foreground shadow-xs"
          : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
      )}
    >
      {label}
    </button>
  );
  return (
    <div
      role="tablist"
      aria-label="Chat list view"
      className="mx-2 mb-1 flex gap-0.5 rounded-lg bg-sidebar-row-hover/60 p-0.5"
    >
      {tab(
        "now",
        <>
          {navRules ? "Home" : "Now"}
          {nowCount > 0 ? (
            <span className="rounded-full bg-warning px-1.5 text-3xs leading-4 text-warning-foreground">
              {nowCount}
            </span>
          ) : null}
        </>,
      )}
      {tab("repos", navRules ? "Repos" : "By repo")}
      {tab("all", "All")}
    </div>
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
}: {
  view: "now" | "repos";
  renderThread: (thread: EnvironmentThreadShell) => ReactNode;
  /** Chats T3 has settled or snoozed. */
  quietKeys: ReadonlySet<string>;
}) {
  const { chats, byKey } = useFleetChats(quietKeys);
  const hub = useHubSidebar();
  const { needs, reminders = [] } = useNeeds();
  const needsYou = useNeedsYouCount();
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
  const navRules = useNavRules();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  // On the phone a pick closes the drawer, as the tab bar's Home and Answer do.
  const closeDrawer = () => {
    if (navRules && isMobile) setOpenMobile(false);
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

  if (view === "now") {
    const entries = buildNow(chats, hub);
    // #27: what agents raised to Rigo, from every chat, above the rest.
    const raised = needs.flatMap((need) => {
      const thread = [...byKey.values()].find(
        (shell) => shell.environmentId === need.environmentId && shell.id === need.threadId,
      );
      return thread ? [{ need, thread }] : [];
    });
    // #95: the heading carries the one Needs you number (test cards too), with its groups.
    const needsSection =
      raised.length === 0 && !needsYou?.total ? null : (
        <section>
          <Caption>
            Needs you ({needsYou ? needsYou.total : raised.length})
            {needsYou ? <NeedsGroupsLine count={needsYou} className="ms-1.5 text-2xs" /> : null}
          </Caption>
          <ul className="flex flex-col gap-px">
            {raised.map(({ need, thread }) => (
              <li key={need.id}>
                {renderThread(thread)}
                <div
                  className={cn(
                    "-mt-0.5 px-2 pb-1 text-2xs leading-snug",
                    need.urgent ? "text-destructive" : "text-warning",
                  )}
                >
                  <div className="truncate font-medium">
                    {need.deploy !== undefined
                      ? "Deploy failed"
                      : need.batch !== undefined
                        ? "Release batch"
                        : need.chatAsk !== undefined
                          ? "From chat"
                          : NEED_LABEL[need.kind]}
                    {" · "}
                    {needContext(need)}
                  </div>
                  <div className="line-clamp-2">{need.text}</div>
                  {/* Any pick closes the drawer, whether the link opens here or in a new tab. */}
                  <span className="contents" onClickCapture={closeDrawer}>
                    <OpenNeedLink look="text" link={needLink(need)} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      );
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
                      {reminder.kind === "check" ? "Check" : "Raised"}
                      {reminder.number !== null ? ` · #${reminder.number}` : ""} · {reminder.text}
                      {thread ? "" : ` · ${reminder.chat ?? reminder.app ?? reminder.title}`}
                    </span>
                    <span className="contents" onClickCapture={closeDrawer}>
                      <OpenNeedLink
                        look="text"
                        link={
                          reminder.threadId
                            ? needLink({
                                threadId: reminder.threadId,
                                environmentId: reminder.environmentId,
                                item: reminder.number === null ? null : { number: reminder.number },
                              })
                            : null
                        }
                      />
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
    if (entries.length === 0 && (needsSection !== null || remindersSection !== null))
      return (
        <div className="flex flex-col px-2" aria-label="Waiting on you">
          {needsSection}
          {remindersSection}
        </div>
      );
    if (entries.length === 0)
      return (
        <p className="px-2 py-8 text-center text-xs text-sidebar-muted-foreground">
          Nothing needs you right now.
        </p>
      );
    const sections: { title: string; entries: NowEntry[] }[] = [];
    for (const entry of entries) {
      const title = entry.kind === "ticket" ? REASONS.ticket : REASONS[entry.reason];
      const last = sections.at(-1);
      if (last?.title === title) last.entries.push(entry);
      else sections.push({ title, entries: [entry] });
    }
    return (
      <div className="flex flex-col px-2" aria-label="Waiting on you">
        {needsSection}
        {sections.map((section) => (
          <section key={section.title}>
            <Caption>
              {section.title} ({section.entries.length})
            </Caption>
            <ul className="flex flex-col gap-px">
              {section.entries.map((entry) =>
                entry.kind === "ticket" ? (
                  <li key={`ticket:${entry.ticket.id}`}>
                    <button
                      type="button"
                      onClick={() => openRepoPage(entry.ticket.app, entry.ticket.id)}
                      className="flex w-full cursor-pointer flex-col rounded-md px-2 py-1.5 text-left hover:bg-sidebar-row-hover"
                    >
                      <span className="w-full truncate text-sm">{entry.ticket.title}</span>
                      <span className="w-full truncate text-2xs text-sidebar-muted-foreground">
                        {entry.ticket.app} · {entry.ticket.waitingFor}
                      </span>
                    </button>
                  </li>
                ) : (
                  <li key={entry.chat.key}>
                    {byKey.get(entry.chat.key) ? renderThread(byKey.get(entry.chat.key)!) : null}
                    {entry.app || entry.label || entry.detail ? (
                      <div className="-mt-0.5 truncate px-2 pb-1 text-2xs text-sidebar-muted-foreground">
                        {[entry.app, entry.label, entry.detail].filter(Boolean).join(" · ")}
                      </div>
                    ) : null}
                  </li>
                ),
              )}
            </ul>
          </section>
        ))}
        {remindersSection}
      </div>
    );
  }

  const sections = buildByRepo(chats, hub);
  return (
    <div className="flex flex-col gap-1 px-2" aria-label="Chats by repo">
      {sections.map((section) => {
        const isCollapsed = collapsed.includes(section.app);
        const doneOpen = openDone.includes(section.app);
        const empty = section.groups.length === 0 && section.done.length === 0;
        return (
          <section key={section.app}>
            {navRules ? (
              // The repo's name opens its page; the chevron folds. Nothing is hover-only.
              <div className="flex items-center gap-0.5 rounded-md hover:bg-sidebar-row-hover">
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
                  {section.needsYou > 0 ? (
                    <span className="rounded-full bg-warning px-1.5 text-3xs leading-4 text-warning-foreground">
                      {section.needsYou}
                    </span>
                  ) : null}
                </button>
              </div>
            ) : (
              <div className="group/repo flex items-center gap-1 rounded-md hover:bg-sidebar-row-hover">
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsed((list) =>
                      list.includes(section.app)
                        ? list.filter((a) => a !== section.app)
                        : [...list, section.app],
                    )
                  }
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-1.5 py-1.5 text-left text-sm font-medium"
                >
                  {empty ? (
                    <span className="size-3.5 shrink-0" />
                  ) : isCollapsed ? (
                    <ChevronRightIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
                  ) : (
                    <ChevronDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
                  )}
                  <span className={cn("truncate", empty && "text-sidebar-muted-foreground")}>
                    {section.app}
                  </span>
                  {section.needsYou > 0 ? (
                    <span className="rounded-full bg-warning px-1.5 text-3xs leading-4 text-warning-foreground">
                      {section.needsYou}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={`Open ${section.app}'s repo page`}
                  onClick={() => openRepoPage(section.app)}
                  className="mr-1 hidden cursor-pointer rounded p-1 text-sidebar-muted-foreground hover:text-sidebar-foreground group-hover/repo:block"
                >
                  <ExternalLinkIcon className="size-3.5" />
                </button>
              </div>
            )}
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
      })}
    </div>
  );
}
