import type { ScopedThreadRef } from "@t3tools/contracts";
import { PenToolIcon } from "lucide-react";
import { useEffect } from "react";

import { useIsReview } from "../../components/review/reviewWindow";
import { Button } from "~/components/ui/button";
import { useOnHub } from "../onHub";
import {
  captureBrowser,
  markupReviewThread,
  openMarkup,
  registerBrowserFrame,
} from "./markupImage";

/** Fleet fork: the browser toolbar's "Mark up" — the current frame opens in the Markup surface. */
export function BrowserMarkupButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly canvas: () => HTMLCanvasElement | null;
  readonly title: string;
}) {
  const onHub = useOnHub();
  const isReview = useIsReview();
  const { threadRef, canvas, title } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets a Page line capture this browser while its toolbar is shown
  useEffect(() => {
    if (!onHub) return;
    return registerBrowserFrame(threadRef, { canvas, title });
  }, [onHub, threadRef, canvas, title]);
  if (!onHub || !isReview) return null;
  const capture = () => {
    void captureBrowser(threadRef).then((shot) => {
      if (shot) openMarkup(threadRef, shot);
    });
  };
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label="Mark up a screenshot"
      title="Mark up a screenshot"
      onClick={capture}
    >
      <PenToolIcon />
    </Button>
  );
}

/** Fleet fork: "Mark up" on a picture in the chat's image viewer, in the Review tab. */
export function ViewerMarkupButton(props: {
  readonly src: string | null;
  readonly name: string;
  readonly onOpened: () => void;
}) {
  // Off the hub nothing mounts, so the viewer never needs the router the button reads.
  return useOnHub() ? <HubViewerMarkupButton {...props} /> : null;
}

function HubViewerMarkupButton(props: {
  readonly src: string | null;
  readonly name: string;
  readonly onOpened: () => void;
}) {
  const isReview = useIsReview();
  const threadRef = markupReviewThread();
  if (!threadRef || !props.src || !isReview) return null;
  const src = props.src;
  return (
    <Button
      size="icon-micro"
      variant="overlay"
      aria-label="Mark up in the side panel"
      title="Mark up in the side panel"
      onClick={() => {
        openMarkup(threadRef, { src, name: props.name });
        props.onOpened();
      }}
    >
      <PenToolIcon className="size-3" aria-hidden="true" />
    </Button>
  );
}
