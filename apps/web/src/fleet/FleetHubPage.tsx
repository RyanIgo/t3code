import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

import { SidebarInset } from "../components/ui/sidebar";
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
import { ItemsHome } from "./home/ItemsHome";
import { MachinesPage } from "./machines/MachineHealth";
import { PhoneAnswerPage } from "./phoneNow/PhoneAnswerPage";
import { PhoneNowPage } from "./phoneNow/PhoneNowPage";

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

/** `?path=` opens a deeper hub page (a repo page) under that sidebar item; only /fleet/ paths. */
export function fleetHubSearch(search: Record<string, unknown>): { path?: string } {
  const path = search.path;
  return typeof path === "string" && path.startsWith("/fleet/") ? { path } : {};
}

/** Fleet fork: one of the hub's admin pages, full width beside the sidebar. */
export function FleetHubPage({ page, path }: { page: string; path?: string | undefined }) {
  const item = useFleetNavItem(page);
  // #2: the phone's own Now and Answer tabs; the bottom bar is their navigation, so no header.
  if (page === "now" || page === "answer")
    return (
      <SidebarInset
        {...workspaceAreaProps("fleet-hub", 1)}
        className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      >
        {page === "now" ? <PhoneNowPage /> : <PhoneAnswerPage />}
      </SidebarInset>
    );
  const src = path ?? item?.path;
  return (
    <SidebarInset
      {...workspaceAreaProps("fleet-hub", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <WorkspaceBreadcrumb ariaLabel="Fleet page" className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <WorkspaceBreadcrumbText>{item?.label ?? "Fleet"}</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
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
