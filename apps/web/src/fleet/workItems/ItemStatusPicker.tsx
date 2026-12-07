import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type ReactElement, useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import {
  currentChoice,
  type ItemMove,
  type ItemStatus,
  MOVE_LABEL,
  STATUS_CHOICES,
} from "./workItems";
import { changeWorkItems } from "./workItemsStore";

/**
 * Fleet fork (#7): whose move an item is, as a chip, and the picker Rigo moves it with (Your move,
 * Agent working, Waiting on someone else, Parked, Done) plus a short note. A popover on the item
 * card; a bottom sheet on the phone. Waiting and Parked need the note (who or what; when).
 */
export interface StatusTarget {
  readonly threadId: string;
  readonly item: { readonly id: string; readonly number: number; readonly title: string };
  readonly status: ItemStatus;
  readonly move: ItemMove;
  readonly hold?: string | null;
}

const MOVE_TONE: Record<ItemMove, string> = {
  you: "bg-fuchsia-600/12 text-fuchsia-700 border-fuchsia-600/30",
  agent: "bg-info/10 text-info border-info/30",
  waiting: "bg-warning/15 text-warning-foreground border-warning/40",
  parked: "bg-muted text-muted-foreground border-border",
  new: "bg-muted text-foreground border-border",
  done: "bg-primary/10 text-primary border-primary/30",
};

/** The chip: whose move it is. `size="touch"` on the phone (44 px tall). */
export function StatusChip(props: {
  readonly move: ItemMove;
  readonly size?: "compact" | "touch";
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold whitespace-nowrap",
        props.size === "touch" ? "min-h-11 px-3 text-xs" : "px-2 py-0.5 text-2xs",
        MOVE_TONE[props.move],
        props.className,
      )}
    >
      {MOVE_LABEL[props.move]}
      <ChevronDownIcon className="size-3 opacity-70" />
    </span>
  );
}

async function setItemStatus(
  target: Pick<StatusTarget, "threadId" | "item">,
  status: ItemStatus,
  reason: string,
): Promise<void> {
  await changeWorkItems(target.threadId, {
    op: "status",
    item: target.item.id,
    status,
    ...(reason ? { reason } : {}),
  });
}

/** The choices and the note; calls onDone after a save. */
function StatusChoices(props: {
  readonly target: StatusTarget;
  readonly touch: boolean;
  readonly onDone: () => void;
}) {
  const { target } = props;
  const current = currentChoice(target.status, target.move);
  const [picked, setPicked] = useState<ItemStatus | null>(current);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const choice = STATUS_CHOICES.find((entry) => entry.status === picked) ?? null;
  const missing = choice?.needsReason === true && note.trim() === "";
  const unchanged = picked === current && note.trim() === "";
  const save = async () => {
    if (!choice || missing || unchanged) return;
    setBusy(true);
    try {
      await setItemStatus(target, choice.status, note.trim());
      props.onDone();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Couldn't change the status",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div role="radiogroup" aria-label="Status" className="flex flex-col gap-1">
        {STATUS_CHOICES.map((entry) => {
          const on = picked === entry.status;
          return (
            <button
              key={entry.status}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPicked(entry.status)}
              className={cn(
                "flex w-full cursor-pointer items-start gap-2 rounded-lg border px-2.5 text-left",
                props.touch ? "min-h-11 py-2" : "py-1.5",
                on ? "border-primary bg-primary/5" : "border-transparent hover:bg-muted",
              )}
            >
              <CheckIcon
                className={cn("mt-0.5 size-4 shrink-0 text-primary", !on && "invisible")}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {entry.label}
                  {entry.status === current ? (
                    <span className="ml-1.5 text-2xs font-normal text-muted-foreground">now</span>
                  ) : null}
                </span>
                <span className="block text-xs text-muted-foreground">{entry.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      {target.hold ? (
        <p className="text-xs text-muted-foreground">Reason now: {target.hold}</p>
      ) : null}
      <Textarea
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder={choice?.placeholder ?? "Optional note"}
        aria-label="Note"
        maxLength={1000}
        className={props.touch ? "min-h-11" : undefined}
      />
      <Button
        type="submit"
        size={props.touch ? "xl" : "sm"}
        disabled={busy || !choice || missing || unchanged}
      >
        {missing ? (choice?.status === "waiting" ? "Say who or what" : "Say when") : "Save"}
      </Button>
    </form>
  );
}

/** The item card's chip, opening the picker in a popover. */
export function ItemStatusPopover(props: { readonly target: StatusTarget }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Status: ${MOVE_LABEL[props.target.move]}. Change it`}
        render={
          <button
            type="button"
            className="cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
          />
        }
      >
        <StatusChip move={props.target.move} />
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" padding="compact">
        {open ? (
          <StatusChoices target={props.target} touch={false} onDone={() => setOpen(false)} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/** The phone's picker: a bottom sheet for one item, or closed when `target` is null. */
export function ItemStatusSheet(props: {
  readonly target: StatusTarget | null;
  readonly onClose: () => void;
  readonly onSaved?: () => void;
}): ReactElement {
  const { target } = props;
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup side="bottom" showCloseButton={false} className="max-h-[88dvh]">
        {target ? (
          <div className="flex min-h-0 flex-col overflow-y-auto pb-safe scrollbar-gutter-both">
            <div className="flex flex-col gap-3 p-4">
              <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30" />
              <SheetTitle>
                #{target.item.number} {target.item.title}
              </SheetTitle>
              <StatusChoices
                target={target}
                touch
                onDone={() => {
                  props.onSaved?.();
                  props.onClose();
                }}
              />
            </div>
          </div>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
