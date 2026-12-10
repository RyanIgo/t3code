import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { PanelsLeftRightIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  isReviewWindow,
  openReviewWindow,
  supportsReviewWindow,
  useIsReview,
  useOneAddress,
  useReviewNavigation,
} from "./reviewWindow";

/** Fleet fork: shows this chat in Review mode, beside its pages, PRs and links. */
export function ReviewWindowButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const router = useRouter();
  // Review opens in place by its address, in the desktop app too.
  const oneAddress = useOneAddress();
  const isReview = useIsReview();
  const review = useReviewNavigation();
  const path = `/${encodeURIComponent(props.environmentId)}/${encodeURIComponent(props.threadId)}`;
  if (oneAddress) {
    if (isReview) return null;
    return <ReviewButtonLook onClick={() => review.open(path)} />;
  }
  if (!supportsReviewWindow() || isReviewWindow()) return null;
  return <ReviewButtonLook onClick={() => openReviewWindow(router.history.createHref(path))} />;
}

function ReviewButtonLook(props: { readonly onClick: () => void }) {
  return (
    <SharedTooltipTrigger
      side="bottom"
      render={
        <button
          type="button"
          aria-label="Open in Review"
          onClick={props.onClick}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-1.5 text-muted-foreground/70 outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      }
      label="Show this chat in Review: no sidebar, with its pages, PRs and links on top."
    >
      <PanelsLeftRightIcon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}
