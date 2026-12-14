import { useState } from "react";

import {
  type ReviewView,
  setReviewView,
  useReviewView,
} from "../../components/review/reviewWindow";
import { useOnHub } from "../onHub";
import { useReleaseFlag } from "../releaseFlags";
import { useChatItemsEmpty } from "../workItems/workItemsStore";
import { ONE_PAGE_FLAG, onePageListShown, onePageView } from "./onePage";

export interface OnePage {
  /** The one page applies: flag on, on the hub, a started chat on a computer. */
  readonly on: boolean;
  /** What the middle column shows. */
  readonly view: ReviewView;
  /** Whether the Work Items list stands on the left. */
  readonly list: boolean;
  /** Flip the middle column; Work Items picked here opens even an empty chat's items. */
  readonly setView: (view: ReviewView) => void;
}

/** Fleet fork: the one page's state for the chat on screen. */
export function useOnePage(input: {
  /** The chat, when this is the one chat page (a started chat on a computer); else null. */
  readonly threadId: string | null;
  /** The address names an item or panel (`?item=`, `?items`, `?panel=`). */
  readonly linked: boolean;
}): OnePage {
  const flag = useReleaseFlag(ONE_PAGE_FLAG);
  const onHub = useOnHub();
  const stored = useReviewView();
  const on = flag && onHub && input.threadId !== null;
  const { loaded, empty } = useChatItemsEmpty(on ? input.threadId : null);
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const view = onePageView({
    stored,
    loaded,
    empty,
    asked: input.linked || (askedFor !== null && askedFor === input.threadId),
  });
  return {
    on,
    view,
    list: onePageListShown({ view, loaded, empty }),
    setView: (next) => {
      if (next === "items") setAskedFor(input.threadId);
      setReviewView(next);
    },
  };
}
