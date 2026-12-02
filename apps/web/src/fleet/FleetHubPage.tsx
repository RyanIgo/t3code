import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

import { SidebarInset } from "../components/ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useFleetNavItem } from "./fleetNav";

/** Fleet fork: one of the hub's admin pages, full width beside the sidebar. */
export function FleetHubPage({ page }: { page: string }) {
  const item = useFleetNavItem(page);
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
      {item ? (
        <iframe
          key={item.path}
          src={item.path}
          title={item.label}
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
