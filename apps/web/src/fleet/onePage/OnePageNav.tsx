import { useRouter } from "@tanstack/react-router";
import { FlaskConicalIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { Button } from "~/components/ui/button";

import { itemHref } from "../fleetLinks";
import { useItemsHome } from "../home/itemsHomeData";
import { useWorkItems } from "../workItems/workItemsStore";
import { nextTestStop, otherItems, stepWalk, type WalkStop, walkOrder } from "./onePage";

/**
 * Fleet fork: Next to test at the top of the one page's list, and J / K / N anywhere on the page
 * outside a text field: J / K walk the list as drawn (this chat, then the repo's other chats),
 * N and the button go to the next item waiting for a test. Each opens on its own chat's page.
 */
export function OnePageNav(props: {
  readonly threadId: string;
  readonly environmentId: string;
  /** The item open in the middle column, if any. */
  readonly open: number | null;
}) {
  const router = useRouter();
  const { items, app } = useWorkItems(props.threadId);
  const others = otherItems(useItemsHome(), app, props.threadId);
  const order = walkOrder(
    { threadId: props.threadId, environmentId: props.environmentId, items },
    others,
  );
  const current = props.open === null ? null : { threadId: props.threadId, number: props.open };
  const next = nextTestStop(order, current);
  const go = (stop: WalkStop) =>
    router.history.push(itemHref(stop.threadId, stop.environmentId, stop.number));

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog], iframe"))
      return;
    const key = event.key.toLowerCase();
    const stop =
      key === "j"
        ? stepWalk(order, current, 1)
        : key === "k"
          ? stepWalk(order, current, -1)
          : key === "n"
            ? next
            : undefined;
    if (stop === undefined) return;
    event.preventDefault();
    if (stop) go(stop);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page-wide J / K / N keys
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  return (
    <div className="shrink-0 px-2 pb-2">
      <Button
        size="xs"
        className="w-full ipad:h-11"
        disabled={next === null}
        onClick={() => next && go(next)}
        aria-label="Next item to test (N)"
      >
        <FlaskConicalIcon /> Next to test
        <kbd className="rounded border border-current/40 px-1 text-2xs ipad:hidden">N</kbd>
      </Button>
    </div>
  );
}
