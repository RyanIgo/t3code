import { useRouter } from "@tanstack/react-router";

import { openReviewWindow } from "~/components/review/reviewWindow";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { useOpenChat } from "../phoneNow/phoneParts";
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
 * Opens a chat's Work Item (or the chat's items) in the Review window; the chat itself when its
 * machine hasn't reported in.
 */
export function useOpenItem() {
  const router = useRouter();
  const openChat = useOpenChat();
  return (
    target: { readonly threadId: string; readonly environmentId: string | null },
    item?: number,
  ) => {
    if (target.environmentId === null) {
      openChat(target.threadId, null);
      return;
    }
    const path = `/${encodeURIComponent(target.environmentId)}/${encodeURIComponent(target.threadId)}${item === undefined ? "" : `?item=${item}`}`;
    if (!openReviewWindow(router.history.createHref(path)))
      toastManager.add({
        type: "error",
        title: "The browser blocked the new window",
        description: "Allow pop-ups for this site.",
      });
  };
}
