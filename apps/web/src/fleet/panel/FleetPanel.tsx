import { SidebarChromeFooter, SidebarChromeHeader } from "~/components/sidebar/SidebarChrome";
import { isElectron } from "~/env";

import { FleetHomeColumn } from "../desktopHome/DesktopHome";

/**
 * Fleet fork (#59): the left panel on every page on a computer, in place of T3's chat list. T3's
 * own top (T3 Code, back / forward, New ticket, pinned hub pages) and bottom (machine usage,
 * Settings, Pull requests, Issues, Usage, Machines, Schedule, Updates) frame the home's column.
 */
export function FleetPanel() {
  return (
    <div data-fleet-panel="" className="flex min-h-0 flex-1 flex-col bg-background">
      <SidebarChromeHeader isElectron={isElectron} chatList={false} />
      <FleetHomeColumn />
      <SidebarChromeFooter fleetPanel />
    </div>
  );
}
