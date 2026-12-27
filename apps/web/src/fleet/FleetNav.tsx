import { useNavigate } from "@tanstack/react-router";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "~/components/ui/sidebar";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { resetHomeView, useSidebarContent } from "./desktopHome/homeSidebar";
import {
  CalendarClockIcon,
  ChartColumnIcon,
  ClipboardListIcon,
  EllipsisIcon,
  FolderGit2Icon,
  HomeIcon,
  ListChecksIcon,
  LayoutDashboardIcon,
  PanelLeftIcon,
  ServerIcon,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { type FleetNavItem, useFleetNav } from "./fleetNavData";
import { QuickTicketButton } from "./quickTicket/QuickTicketButton";
import { SignInButton } from "./signIn/SignInButton";
import { YourTurnCount } from "./yourTurn/YourTurnDrawer";

const ICONS: Record<string, ReactNode> = {
  home: <HomeIcon />,
  repos: <FolderGit2Icon />,
  progress: <ChartColumnIcon />,
  summary: <ClipboardListIcon />,
  machines: <ServerIcon />,
  scheduled: <CalendarClockIcon />,
  how: <ListChecksIcon />,
};

/**
 * Fleet fork: the hub's admin pages as sidebar items. The sidebar passes its own item so these
 * look like upstream's; each opens /hub/<id> (routes/_chat.hub.$page.tsx).
 */
const iconOf = (item: FleetNavItem) => ICONS[item.icon ?? ""] ?? <LayoutDashboardIcon />;

/** Fleet fork: pinned hub pages as buttons in the sidebar's top bar, beside the order button. */
export function FleetHeaderLinks() {
  // #95: the Repos board retired; Repos in the left panel covers it.
  // One Home on a computer: the column's Home (and the brand); no pinned Home icon.
  const desktop = !useSidebarMobile().isMobile;
  const nav = useFleetNav();
  const items = nav.filter(
    (item) => item.pinned && item.id !== "repos" && !(desktop && item.id === "overview"),
  );
  const shown = nav.some((item) => item.pinned && item.id !== "repos");
  const navigate = useNavigate();
  const links = items.map((item) => (
    <SharedTooltipTrigger
      key={item.id}
      side="bottom"
      label={item.label}
      render={
        <button
          type="button"
          aria-label={item.label}
          onClick={() => {
            // #33: Home always lands on the plain home: nothing open, T3's chat list folded away.
            if (item.id === "overview") resetHomeView();
            void navigate({ to: "/hub/$page", params: { page: item.id } });
          }}
          className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
        />
      }
    >
      {iconOf(item)}
    </SharedTooltipTrigger>
  ));
  // Fleet fork: + Ticket sits with the hub links (only on the hub).
  return shown ? (
    <>
      {desktop ? <YourTurnCount /> : null}
      <QuickTicketButton />
      {links}
      <SignInButton />
    </>
  ) : null;
}

/** #59: on T3's chat list (☰ → All chats) on a computer, the way back to the fleet panel. */
export function FleetPanelReturn() {
  const shown = useSidebarContent() === "chats";
  const desktop = !useSidebarMobile().isMobile;
  if (!shown || !desktop) return null;
  return (
    <SharedTooltipTrigger
      side="bottom"
      label="Back to the fleet panel"
      render={
        <button
          type="button"
          aria-label="Back to the fleet panel"
          onClick={resetHomeView}
          className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
        />
      }
    >
      <PanelLeftIcon />
    </SharedTooltipTrigger>
  );
}

export function FleetNavItems({
  Item,
  onNavigate,
}: {
  Item: ComponentType<{ icon: ReactNode; label: string; onClick: () => void }>;
  onNavigate?: () => void;
}) {
  const items = useFleetNav().filter((item) => !item.pinned);
  const navigate = useNavigate();
  return items.map((item) => (
    <Item
      key={item.id}
      icon={iconOf(item)}
      label={item.label}
      onClick={() => {
        onNavigate?.();
        void navigate({ to: "/hub/$page", params: { page: item.id } });
      }}
    />
  ));
}

/** A row of the phone drawer's More menu (the drawer's icons, each with its name). */
export function DrawerMoreItem(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <MenuItem density="touch" className="min-h-11" onClick={props.onClick}>
      {props.icon}
      {props.label}
    </MenuItem>
  );
}

/** On the phone the drawer's footer icons fold into one More button; elsewhere they show as they are. */
export function DrawerMore(props: { readonly more: boolean; readonly children: ReactNode }) {
  if (!props.more) return props.children;
  return (
    <SidebarMenuItem className="shrink-0">
      <Menu>
        <MenuTrigger
          render={
            <SidebarMenuButton aria-label="More" className="ipad:min-h-11">
              <EllipsisIcon />
              <span>More</span>
            </SidebarMenuButton>
          }
        />
        <MenuPopup align="start" side="top">
          {props.children}
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
