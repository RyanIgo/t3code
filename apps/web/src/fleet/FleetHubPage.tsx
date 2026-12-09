import { useNavigate } from "@tanstack/react-router";
import { HomeIcon, PanelLeftIcon } from "lucide-react";
import { useState } from "react";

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
import { DesktopRepoPage } from "./desktopHome/DesktopRepoPage";
import { resetHomeView, showHomeChats, useHomeChatsShown } from "./desktopHome/homeSidebar";
import { TipButton } from "./TipButton";
import { ItemsHome } from "./home/ItemsHome";
import { MachinesPage } from "./machines/MachineHealth";
import { PhoneAnswerPage } from "./phoneNow/PhoneAnswerPage";
import { PhoneNowPage } from "./phoneNow/PhoneNowPage";
import { PhoneItemsPage } from "./phoneItems/PhoneItemsPage";
import { appFromPath } from "./phoneRepos/phoneReposData";
import { PhoneRepoPage, PhoneReposList } from "./phoneRepos/PhoneReposPage";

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
function NativeHubPage({ page }: { page: string }) {
  if (page === "overview") return <ItemsHome />;
  if (page === "machines") return <MachinesPage />;
  if (page === "scheduled") return <ScheduledHubPage />;
  return null;
}
const NATIVE = new Set(["overview", "machines", "scheduled"]);

export interface FleetHubSearch {
  readonly path?: string;
  /**
   * "classic": the home before #11 (Work Items by chat), kept in the new home's menu; with a repo
   * path, the hub's own repo page instead of the desktop one (#11 pass 2).
   */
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
  const item = Number(search.item);
  const ticket = text(search.ticket);
  return {
    ...(ticket && /^[\w-]{1,40}$/.test(ticket) ? { ticket } : {}),
    ...(open ? { open } : {}),
    ...(Number.isInteger(item) && item > 0 ? { item } : {}),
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
function phonePage(page: string, search: FleetHubSearch, isMobile: boolean) {
  if (page === "overview" && !isMobile && !search.path && search.view !== "classic")
    return <DesktopHome search={search} />;
  if (page === "now") return <PhoneNowPage />;
  if (page === "answer") return <PhoneAnswerPage />;
  if (page === "items" && search.thread)
    return <PhoneItemsPage threadId={search.thread} environmentId={search.env ?? null} />;
  if (page === "repos" && isMobile) {
    const app = appFromPath(search.path);
    return app ? <PhoneRepoPage key={app} app={app} /> : <PhoneReposList />;
  }
  // #11 pass 2: a repo on a computer opens the desktop repo page; ☰ keeps the hub's own page.
  if (page === "repos" && search.view !== "classic") {
    const app = appFromPath(search.path);
    if (app) return <DesktopRepoPage key={app} app={app} />;
  }
  return null;
}

/** #32, #34: Your repos has no T3 chat list, so its bar carries Home. */
function HomeButton() {
  const navigate = useNavigate();
  return (
    <TipButton
      size="icon-sm"
      variant="ghost"
      label="Home"
      onClick={() => {
        resetHomeView();
        void navigate({ to: "/hub/$page", params: { page: "overview" } });
      }}
    >
      <HomeIcon />
    </TipButton>
  );
}

/** Brings T3's chat list back for this visit, as on the home. */
function ChatListToggle() {
  const shown = useHomeChatsShown();
  return (
    <TipButton
      size="icon-sm"
      variant="ghost"
      label={shown ? "Hide T3's chat list" : "Show T3's chat list"}
      aria-pressed={shown}
      onClick={() => showHomeChats(!shown)}
    >
      <PanelLeftIcon />
    </TipButton>
  );
}

/** Fleet fork: one of the hub's admin pages, full width beside the sidebar. */
export function FleetHubPage({ page, search }: { page: string; search: FleetHubSearch }) {
  const item = useFleetNavItem(page);
  const { isMobile } = useSidebar();
  const path = search.path;
  // #2, #8: the phone's own Now, Answer, Repos and Work Items; the bottom bar is their
  // navigation, so no header. Repos on a computer stays the hub's page.
  const phone = phonePage(page, search, isMobile);
  if (phone)
    return (
      <SidebarInset
        {...workspaceAreaProps("fleet-hub", 1)}
        className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      >
        {phone}
      </SidebarInset>
    );
  const src = path ?? item?.path;
  return (
    <SidebarInset
      {...workspaceAreaProps("fleet-hub", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="gap-1 border-b">
        {page === "repos" && !isMobile ? <HomeButton /> : null}
        <WorkspaceBreadcrumb ariaLabel="Fleet page" className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <WorkspaceBreadcrumbText>{item?.label ?? "Fleet"}</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {page === "repos" && !isMobile ? <ChatListToggle /> : null}
      </WorkspacePageHeader>
      {item && NATIVE.has(page) && !path ? (
        <NativeHubPage page={page} />
      ) : item ? (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- the hub's own same-origin pages; a sandbox allowing their scripts would protect nothing
        <iframe
          key={src}
          src={src}
          title={item.label}
          allow="clipboard-write"
          className="min-h-0 w-full flex-1 border-0 bg-background"
        />
      ) : (
        <div className="p-6 text-muted-foreground text-sm">
          This page is on the fleet hub. Open T3 from the hub's address to see it.
        </div>
      )}
    </SidebarInset>
  );
}
