import { ArrowDownUpIcon, ListIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useFleetSidebarOrder } from "./fleetSidebarOrder";

/** Fleet fork: switches the chat list between a held order and activity order. */
export function SidebarOrderButton() {
  const [order, setOrder] = useFleetSidebarOrder();
  const fixed = order === "fixed";
  const label = fixed
    ? "Order held: chats and folders stay put, and new chats appear on top. Click to sort by activity."
    : "Sorted by activity: sending moves a chat and its folder up. Click to hold the order.";
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          aria-pressed={fixed}
          onClick={() => setOrder(fixed ? "activity" : "fixed")}
          className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      }
    >
      {fixed ? (
        <ListIcon aria-hidden className="size-3.5" />
      ) : (
        <ArrowDownUpIcon aria-hidden className="size-3.5" />
      )}
    </SharedTooltipTrigger>
  );
}
