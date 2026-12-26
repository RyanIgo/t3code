import { useNavigate } from "@tanstack/react-router";
import { ListChecksIcon } from "lucide-react";

import type { ScopedThreadRef } from "@t3tools/contracts";

import { useSidebar } from "~/components/ui/sidebar";

import { ArtifactsButton } from "../artifacts/ArtifactsButton";
import { useOnHub } from "../onHub";
import { useWorkItems } from "../workItems/workItemsStore";

/** Fleet fork (#8): "Items" in a chat's header on the phone, opening its Work Items. */
export function PhoneItemsButton(props: { readonly threadRef: ScopedThreadRef }) {
  // Off the hub nothing mounts, so the header never needs the sidebar the button reads.
  return useOnHub() ? <PhoneOnlyItemsButton {...props} /> : null;
}

function PhoneOnlyItemsButton(props: { readonly threadRef: ScopedThreadRef }) {
  const { isMobile } = useSidebar();
  if (!isMobile) return null;
  // The narrow layout has no Chat · Artifacts · Work Items switch, so Artifacts sits beside Items.
  return (
    <>
      <ArtifactsButton look="outline" threadRef={props.threadRef} />
      <ItemsButton
        environmentId={props.threadRef.environmentId}
        threadId={props.threadRef.threadId}
      />
    </>
  );
}

function ItemsButton(props: { readonly environmentId: string; readonly threadId: string }) {
  const navigate = useNavigate();
  const { items } = useWorkItems(props.threadId);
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
      // As tall as the icons beside it, clear of the strip at the top edge; still easy to tap.
      className="relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium after:absolute after:inset-x-0 after:-inset-y-2"
    >
      <ListChecksIcon className="size-4" /> Items
      {yours > 0 ? (
        <span className="ms-0.5 min-w-4 rounded-full bg-guest px-1 text-3xs leading-4 font-semibold text-white">
          {yours}
        </span>
      ) : null}
    </button>
  );
}
