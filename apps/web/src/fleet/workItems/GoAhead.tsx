import { CheckIcon, ShieldAlertIcon, XIcon } from "lucide-react";

import { Button } from "~/components/ui/button";

import type { Deploy, WorkItem } from "./workItems";

/** Approve / Decline on a deploy stopped for Rigo's go-ahead, whatever its item's status. */
export const GO_AHEAD_FLAG = "44497a68bd74-ok";

/** The go-ahead `deploy` waits on, while its item's ask is still unanswered. */
export function openGoAhead(
  deploy: Deploy,
  items: ReadonlyArray<WorkItem>,
): { readonly text: string; readonly item: WorkItem } | null {
  const wait = deploy.waitingFor;
  if (!wait) return null;
  const item = items.find((entry) => entry.number === wait.item);
  return item?.block ? { text: wait.text, item } : null;
}

export function GoAheadBar(props: {
  readonly ask: { readonly text: string; readonly item: WorkItem };
  readonly busy: boolean;
  readonly onAnswer: (answer: "Approve" | "Decline") => void;
}) {
  return (
    <div
      role="group"
      aria-label="Your go-ahead"
      className="mt-2 rounded-md border border-warning/50 bg-warning/10 px-2.5 py-2 text-xs"
    >
      <p className="flex items-start gap-1.5">
        <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <span className="flex-1">
          <span className="font-semibold">Stopped for your go-ahead</span> (#{props.ask.item.number}
          ): {props.ask.text}
        </span>
      </p>
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={props.busy}
          onClick={() => props.onAnswer("Decline")}
        >
          <XIcon /> Decline
        </Button>
        <Button size="xs" disabled={props.busy} onClick={() => props.onAnswer("Approve")}>
          <CheckIcon /> Approve
        </Button>
      </div>
    </div>
  );
}
