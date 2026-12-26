import { Navigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useFleetNavItem } from "./fleetNavData";
import { SettingsScopeProvider } from "../components/settings/SettingsScopeContext";
import type { SettingsScopeSearch } from "../components/settings/settingsScope";
import { ScheduledTasksSettings } from "../components/settings/ScheduledTasksSettings";
import { DesktopHome } from "./desktopHome/DesktopHome";
import { MachinesPage } from "./machines/MachineHealth";
import { parseProgressSearch, type ProgressSearch } from "./progress/progress.logic";
import { ProgressPage } from "./progress/ProgressPage";
import { SummaryPage } from "./summary/SummaryPage";
import { PhoneAnswerPage } from "./phoneNow/PhoneAnswerPage";
import { PhoneItemsPage } from "./phoneItems/PhoneItemsPage";
import { PhoneChatsPage } from "./phoneChats/PhoneChatsPage";
import { PhoneRepoListPage } from "./phoneRepos/PhoneRepoListPage";
import { usePhoneFixes } from "./phoneTabs/phoneFixes";
import { useTablet } from "./touch/ipad";
import { useHubHomeStatus } from "./phoneRepos/phoneReposData";
import { homeForward } from "./homeForwards";
import { installFrameLinksInPlace } from "./fleetLinks";
import { installLinkMenu } from "./linkMenu";
import { holdFrameLeft } from "./leftHalf";
import { HubReadOnlyBanner } from "./HubReadOnlyBanner";
import { PhoneHome } from "./phoneHome/PhoneHome";
import { legacyRepoLink } from "./repoAddress";
import { useRepoLinks } from "./useRepoLinks";

/** Scheduled tasks with the settings page's project and machine pickers, kept on this page. */
function ScheduledHubPage() {
  const [scope, setScope] = useState<SettingsScopeSearch>({});
  return (
    <SettingsScopeProvider search={scope} onChange={setScope}>
      <ScheduledTasksSettings wide />
    </SettingsScopeProvider>
  );
}

/** Hub pages T3 draws itself; the rest are the hub's own html in a frame. */
function NativeHubPage({ page, search }: { page: string; search: FleetHubSearch }) {
  if (page === "summary") return <SummaryPage />;
  if (page === "machines") return <MachinesPage />;
  if (page === "scheduled") return <ScheduledHubPage />;
  if (page === "progress") return <ProgressPage search={search} />;
  return null;
}
const NATIVE = new Set(["machines", "scheduled", "progress", "summary"]);
/** Their names, so they draw before the hub's page list answers. */
const NATIVE_LABEL: Record<string, string> = {
  machines: "Machines",
  scheduled: "Scheduled tasks",
  progress: "Progress",
  summary: "Friday summary",
};

export interface FleetHubSearch extends ProgressSearch {
  readonly path?: string;
  /** "classic": the retired Classic home or the hub's own repo page; both forward (#95). */
  readonly view?: "classic";
  /** The phone's Work Items page (#8): the chat, and its machine when known. */
  readonly thread?: string;
  readonly env?: string;
  /** What the desktop home shows on its right (#11 pass 3); see parseHomeOpen. */
  readonly open?: string;
  /** The Work Item open there, by number. */
  readonly item?: number;
  /** #17: the ticket open in a repo page's ticket panel, or "all" for its ticket list. */
  readonly ticket?: string;
}

/**
 * `?path=` opens a deeper hub page (a repo page) under that sidebar item; only /fleet/ paths.
 * `?thread=&env=` name the chat whose Work Items the phone's items page shows.
 */
export function fleetHubSearch(search: Record<string, unknown>): FleetHubSearch {
  const text = (value: unknown) =>
    typeof value === "string" && value.length > 0 && value.length < 200 ? value : undefined;
  const path = text(search.path);
  const thread = text(search.thread);
  const env = text(search.env);
  const open = text(search.open);
  const rawItem = text(String(search.item ?? ""));
  const item = rawItem === undefined ? Number.NaN : Number(rawItem);
  const ticket = text(search.ticket);
  return {
    ...parseProgressSearch(search),
    ...(ticket && /^[\w-]{1,40}$/.test(ticket) ? { ticket } : {}),
    ...(open ? { open } : {}),
    // Item 0 is the chat's Agent asks; FleetHubPage keeps it only with its flag on.
    ...(Number.isInteger(item) && item >= 0 ? { item } : {}),
    ...(path?.startsWith("/fleet/") ? { path } : {}),
    ...(search.view === "classic" ? { view: "classic" as const } : {}),
    ...(thread ? { thread } : {}),
    ...(env ? { env } : {}),
  };
}

/**
 * Pages that draw their own top bar: the phone's own pages (#2, #8), the desktop home and repo
 * page (#11); null for a page with the usual header.
 */
function phonePage(page: string, search: FleetHubSearch, isMobile: boolean, fixes: boolean) {
  // The phone's Repos tab is a page again (the retired board's address, now a list).
  if (page === "repos" && !search.path && isMobile && fixes) return <PhoneRepoListPage />;
  // #95: one home; the phone's is the computer's list.
  if (page === "overview" && !search.path)
    return isMobile ? <PhoneHome search={search} /> : <DesktopHome search={search} />;
  if (page === "answer") return <PhoneAnswerPage />;
  // The phone's Chats tab.
  if (page === "chats") return <PhoneChatsPage />;
  // #61: on a computer an item opens the full Work Items screen, never the phone's card.
  if (page === "items" && search.thread)
    return isMobile ? (
      <PhoneItemsPage
        threadId={search.thread}
        environmentId={search.env ?? null}
        item={search.item ?? null}
      />
    ) : (
      <DesktopHome search={{ ...search, open: "items" }} />
    );
  return null;
}

/** Fleet fork: one of the hub's admin pages, full width beside the sidebar. */
export function FleetHubPage({ page, search }: { page: string; search: FleetHubSearch }) {
  // A link to item 0 (Agent asks) lands on it.
  const item = useFleetNavItem(page);
  const { isMobile } = useSidebar();
  const fixes = usePhoneFixes();
  const tablet = useTablet();
  const path = search.path;
  // #95: an older repo page address (bookmark, notification, past chat) forwards to /repos/<name>,
  // once the repo list says the page's name.
  const router = useRouter();
  const links = useRepoLinks();
  const home = useHubHomeStatus();
  const legacy = legacyRepoLink(page, search, router.state.location.hash);
  const forward =
    legacy && (home.loaded || home.error !== null) ? links.href(legacy.app, legacy.ticket) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- swaps an older address for the repo's own once the repo list is in
  useEffect(() => {
    if (forward) router.history.replace(forward);
  }, [forward, router]);
  if (legacy)
    return (
      <SidebarInset
        {...workspaceAreaProps("fleet-hub", 1)}
        className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      >
        <div className="p-6 text-muted-foreground text-sm">Opening the repo page…</div>
      </SidebarInset>
    );
  // #95: the retired homes' addresses open the one home (a link naming a repo went above).
  const phoneRepos = page === "repos" && !path && isMobile && fixes;
  // An iPad leaving Split View widens past the phone's Answer and Chats tabs; those are
  // phone-only pages, so it returns to the home.
  const leftSplitView = tablet && !isMobile && (page === "answer" || page === "chats");
  const homeTo = phoneRepos ? null : leftSplitView ? {} : homeForward(page, search);
  if (homeTo)
    return <Navigate to="/hub/$page" params={{ page: "overview" }} search={homeTo} replace />;
  // #2, #8: the phone's own Now, Answer, Repos and Work Items; the bottom bar is their
  // navigation, so no header. Repos on a computer stays the hub's page.
  const phone = phonePage(page, search, isMobile, fixes);
  if (phone)
    return (
      <SidebarInset
        {...workspaceAreaProps("fleet-hub", 1)}
        className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      >
        <HubReadOnlyBanner />
        {phone}
      </SidebarInset>
    );
  const src = path ?? item?.path;
  // Machines and Scheduled are T3's own; they need nothing from the hub's page list.
  const native = NATIVE.has(page) && !path;
  const label = item?.label ?? NATIVE_LABEL[page] ?? "Fleet";
  return (
    <SidebarInset
      {...workspaceAreaProps("fleet-hub", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="gap-1 border-b">
        <WorkspaceBreadcrumb ariaLabel="Fleet page" className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <WorkspaceBreadcrumbText>{label}</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      <HubReadOnlyBanner />
      {native ? (
        <NativeHubPage page={page} search={search} />
      ) : item ? (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- the hub's own same-origin pages; a sandbox allowing their scripts would protect nothing
        <iframe
          key={src}
          src={src}
          title={item.label}
          allow="clipboard-write"
          className="min-h-0 w-full flex-1 border-0 bg-background"
          onLoad={(event) => {
            installLinkMenu(event.currentTarget.contentDocument, event.currentTarget);
            holdFrameLeft(event.currentTarget.contentDocument);
            // Its links to chats and repo pages open in place, not a new tab.
            installFrameLinksInPlace(
              event.currentTarget.contentDocument,
              (to) => router.history.push(to),
              false,
            );
          }}
        />
      ) : (
        <div className="p-6 text-muted-foreground text-sm">
          This page is on the fleet hub. Open T3 from the hub's address to see it.
        </div>
      )}
    </SidebarInset>
  );
}
