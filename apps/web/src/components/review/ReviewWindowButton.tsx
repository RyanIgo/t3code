import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { PanelsLeftRightIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { isReviewWindow, openReviewWindow, supportsReviewWindow } from "./reviewWindow";

/** Fleet fork: opens this chat in its own Review tab, beside its pages, PRs and links. */
export function ReviewWindowButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const router = useRouter();
  if (!supportsReviewWindow() || isReviewWindow()) return null;
  const open = () => {
    const path = `/${encodeURIComponent(props.environmentId)}/${encodeURIComponent(props.threadId)}`;
    if (!openReviewWindow(router.history.createHref(path))) {
      toastManager.add({
        type: "error",
        title: "The browser blocked the Review tab",
        description: "Allow pop-ups for this site, then try again.",
      });
    }
  };
  return (
    <SharedTooltipTrigger
      side="bottom"
      render={
        <button
          type="button"
          aria-label="Open in a Review tab"
          onClick={open}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-1.5 text-muted-foreground/70 outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      }
      label="Open this chat in its own Review tab: no sidebar, with its pages, PRs and links on top. Drag it to your second screen."
    >
      <PanelsLeftRightIcon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}
