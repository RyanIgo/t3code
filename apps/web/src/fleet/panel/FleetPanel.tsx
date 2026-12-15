import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { SidebarChromeFooter, SidebarChromeHeader } from "~/components/sidebar/SidebarChrome";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { isElectron } from "~/env";

import { FleetHomeColumn } from "../desktopHome/DesktopHome";
import { usePhonePanel } from "../desktopHome/homeSidebar";

/** On the phone the drawer closes once a pick in it opens a page or a chat. */
function useCloseOnPick(phone: boolean): void {
  const href = useLocation({ select: (location) => location.href });
  const { setOpenMobile } = useSidebarMobile();
  const seen = useRef(href);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the phone drawer (owned by the sidebar) when a pick in it navigates
  useEffect(() => {
    if (seen.current === href) return;
    seen.current = href;
    if (phone) setOpenMobile(false);
  }, [href, phone, setOpenMobile]);
}

/**
 * Fleet fork (#59): the left panel on every page on a computer, in place of T3's chat list. T3's
 * own top (T3 Code, back / forward, New ticket, pinned hub pages) and bottom (machine usage,
 * Settings, Pull requests, Issues, Usage, Machines, Schedule, Updates) frame the home's column.
 * On the phone it is the drawer, its rows sized for a finger (`data-fleet-touch`).
 */
export function FleetPanel() {
  const phone = usePhonePanel();
  useCloseOnPick(phone);
  return (
    <div
      data-fleet-panel=""
      data-fleet-touch={phone ? "" : undefined}
      className="flex min-h-0 flex-1 flex-col bg-background"
    >
      <SidebarChromeHeader isElectron={isElectron} chatList={false} />
      <FleetHomeColumn />
      <SidebarChromeFooter fleetPanel />
    </div>
  );
}
