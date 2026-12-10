import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { PanelsLeftRightIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { isReviewWindow, openReviewWindow, supportsReviewWindow } from "./reviewWindow";
import { useNavRules } from "~/fleet/navRules";

/** Fleet fork: shows this chat in Review mode, beside its pages, PRs and links. */
export function ReviewWindowButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const router = useRouter();
  const navRules = useNavRules();
  if (!supportsReviewWindow() || isReviewWindow()) return null;
  const open = () => {
    const path = `/${encodeURIComponent(props.environmentId)}/${encodeURIComponent(props.threadId)}`;
    if (!openReviewWindow(router.history.createHref(path))) {
      toastManager.add({
        type: "error",
        title: navRules ? "The browser blocked Review" : "The browser blocked the Review tab",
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
          aria-label="Open in Review"
          onClick={open}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-1.5 text-muted-foreground/70 outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      }
      label="Show this chat in Review: no sidebar, with its pages, PRs and links on top."
    >
      <PanelsLeftRightIcon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}
