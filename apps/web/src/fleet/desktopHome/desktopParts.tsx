import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";

import { openReviewWindow } from "~/components/review/reviewWindow";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { itemHref } from "../fleetLinks";
import { repoInitials } from "./desktopHomeData";
import { useNavRules } from "../navRules";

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
 * when its machine hasn't reported in (#61).
 */
export function useOpenItem() {
  const router = useRouter();
  const navRules = useNavRules();
  return (
    target: { readonly threadId: string; readonly environmentId: string | null },
    item?: number,
  ) => {
    if (
      !openReviewWindow(
        router.history.createHref(itemHref(target.threadId, target.environmentId, item)),
      )
    )
      toastManager.add({
        type: "error",
        // One word for it, Review.
        title: navRules ? "The browser blocked Review" : "The browser blocked the new window",
        description: "Allow pop-ups for this site.",
      });
  };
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
