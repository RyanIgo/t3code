import { useNavigate } from "@tanstack/react-router";
import { FolderGit2Icon, LayoutDashboardIcon, ServerIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { useFleetNav } from "./fleetNav";

const ICONS: Record<string, ReactNode> = {
  repos: <FolderGit2Icon />,
  machines: <ServerIcon />,
};

/**
 * Fleet fork: the hub's admin pages as sidebar items. The sidebar passes its own item so these
 * look like upstream's; each opens /hub/<id> (routes/_chat.hub.$page.tsx).
 */
export function FleetNavItems({
  Item,
  onNavigate,
}: {
  Item: ComponentType<{ icon: ReactNode; label: string; onClick: () => void }>;
  onNavigate?: () => void;
}) {
  const items = useFleetNav();
  const navigate = useNavigate();
  return items.map((item) => (
    <Item
      key={item.id}
      icon={ICONS[item.icon ?? ""] ?? <LayoutDashboardIcon />}
      label={item.label}
      onClick={() => {
        onNavigate?.();
        void navigate({ to: "/hub/$page", params: { page: item.id } });
      }}
    />
  ));
}
