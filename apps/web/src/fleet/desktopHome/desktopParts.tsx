import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";

import { useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

import { itemAddressFor, itemHref, ONE_CHAT_FLAG } from "../fleetLinks";
import { useReleaseFlag } from "../releaseFlags";
import { repoInitials } from "./desktopHomeData";

/** Fleet fork (#11): pieces the desktop home and the desktop repo page share. */

export const LOOK_DOT = {
  waiting: "bg-warning",
  working: "bg-info",
  idle: "bg-muted-foreground/50",
  none: "bg-border",
} as const;

export function RepoBadge(props: { readonly app: string; readonly large?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md bg-muted font-semibold text-muted-foreground",
        props.large ? "size-8 text-xs" : "size-7 text-2xs",
      )}
    >
      {repoInitials(props.app)}
    </span>
  );
}

/**
 * Opens a chat's Work Item (or the chat's items) in the Review window; the hub's Work Items page
 * when its machine hasn't reported in (#61). In place at the item's one address, the same
 * on the web and in the desktop app.
 */
export function useOpenItem() {
  const router = useRouter();
  const href = useItemHref();
  return (
    target: { readonly threadId: string; readonly environmentId: string | null },
    item?: number,
  ) => {
    router.history.push(href(target.threadId, target.environmentId, item));
  };
}

/** itemHref as every link should use it here: the one Review address. */
export function useItemHref() {
  const { isMobile } = useSidebar();
  const oneChat = useReleaseFlag(ONE_CHAT_FLAG);
  return (threadId: string, environmentId: string | null, item?: number): string =>
    itemAddressFor(itemHref(threadId, environmentId, item, true, oneChat), isMobile, oneChat);
}

/**
 * #11 pass 3: the bar on top of what the desktop home shows on its right. The window's own top
 * bar is the left column's, so this one is plain (the `electron` prop matches the page header's).
 */
export function PaneHeader(props: {
  readonly electron?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <header
      className={cn(
        "flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-3 px-4",
        props.className,
      )}
    >
      {props.children}
    </header>
  );
}
