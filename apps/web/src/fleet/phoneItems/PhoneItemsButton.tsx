import { useNavigate } from "@tanstack/react-router";
import { ListChecksIcon } from "lucide-react";

import { useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

import { useOnHub } from "../onHub";
import { PHONE_FIXES_FLAG } from "../phoneFixes";
import { useReleaseFlag } from "../releaseFlags";
import { useWorkItems } from "../workItems/workItemsStore";

/** Fleet fork (#8): "Items" in a chat's header on the phone, opening its Work Items. */
export function PhoneItemsButton(props: {
  readonly environmentId: string;
  readonly threadId: string;
}) {
  // Off the hub nothing mounts, so the header never needs the sidebar the button reads.
  return useOnHub() ? <PhoneOnlyItemsButton {...props} /> : null;
}

function PhoneOnlyItemsButton(props: {
  readonly environmentId: string;
  readonly threadId: string;
}) {
  const { isMobile } = useSidebar();
  return isMobile ? <ItemsButton {...props} /> : null;
}

function ItemsButton(props: { readonly environmentId: string; readonly threadId: string }) {
  const navigate = useNavigate();
  const { items } = useWorkItems(props.threadId);
  // The short label leaves the bar to the chat's name.
  const short = useReleaseFlag(PHONE_FIXES_FLAG);
  const yours = items.filter((item) => item.summary.needsYou && !item.stashed).length;
  return (
    <button
      type="button"
      aria-label={yours > 0 ? `Work Items, ${yours} waiting on you` : "Work Items"}
      onClick={() =>
        void navigate({
          to: "/hub/$page",
          params: { page: "items" },
          search: { thread: props.threadId, env: props.environmentId },
        })
      }
      className={cn(
        "relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium",
        // As tall as the icons beside it, clear of the strip at the top edge; still easy to tap.
        short && "h-7 after:absolute after:inset-x-0 after:-inset-y-2",
      )}
    >
      <ListChecksIcon className="size-4" /> {short ? "Items" : "Work Items"}
      {yours > 0 ? (
        <span className="ms-0.5 min-w-4 rounded-full bg-guest px-1 text-3xs leading-4 font-semibold text-white">
          {yours}
        </span>
      ) : null}
    </button>
  );
}
