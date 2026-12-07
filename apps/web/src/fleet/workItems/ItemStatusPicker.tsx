import { BanIcon, CheckIcon, ChevronDownIcon, CircleCheckBigIcon } from "lucide-react";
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
  pillLabel,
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
  readonly wontDo?: string | null;
}

/**
 * One colour per whose-move (#7 round 2), the same on the item list, the item card, Needs you and
 * the phone. Light mode: solid tints with dark text so each reads at a glance.
 */
const MOVE_TONE: Record<ItemMove, string> = {
  you: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300",
  agent: "bg-sky-100 text-sky-800 border-sky-300",
  waiting: "bg-amber-100 text-amber-900 border-amber-300",
  parked: "bg-slate-100 text-slate-700 border-slate-300",
  new: "bg-white text-zinc-700 border-zinc-300",
  done: "bg-emerald-100 text-emerald-800 border-emerald-300",
};
const DOT_TONE: Record<ItemMove, string> = {
  you: "bg-fuchsia-600",
  agent: "bg-sky-600",
  waiting: "bg-amber-500",
  parked: "bg-slate-400",
  new: "bg-zinc-400",
  done: "bg-emerald-600",
};

/**
 * The status pill: whose move it is, or "Won't do". `size="touch"` on the phone (44 px tall).
 * `changeable` adds the chevron that says a tap opens the picker.
 */
export function StatusPill(props: {
  readonly move: ItemMove;
  readonly wontDo?: string | null;
  readonly size?: "compact" | "touch";
  readonly changeable?: boolean;
  readonly className?: string;
}) {
  const wont = props.move === "done" && Boolean(props.wontDo);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold whitespace-nowrap",
        props.size === "touch" ? "min-h-11 px-3 text-xs" : "px-2 py-0.5 text-2xs",
        wont ? "border-border bg-muted text-muted-foreground" : MOVE_TONE[props.move],
        props.className,
      )}
    >
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", wont ? "bg-muted-foreground" : DOT_TONE[props.move])}
      />
      {pillLabel(props.move, props.wontDo)}
      {props.changeable === false ? null : <ChevronDownIcon className="size-3 opacity-70" />}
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

/**
 * Close an item (#7 round 2): Done, or Won't do with a short reason (it stays in Done with that
 * label). One form for the item card, Needs you and the phone.
 */
export function CloseItemForm(props: {
  readonly target: Pick<StatusTarget, "threadId" | "item">;
  readonly touch: boolean;
  readonly onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const close = async (outcome: "done" | "wontdo") => {
    if (outcome === "wontdo" && !reason.trim()) return;
    setBusy(true);
    try {
      await changeWorkItems(props.target.threadId, {
        op: "status",
        item: props.target.item.id,
        status: "done",
        outcome,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toastManager.add({
        type: "success",
        title: `#${props.target.item.number} closed${outcome === "wontdo" ? " as won't do" : ""}`,
      });
      props.onDone();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Couldn't close it",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  };
  const size = props.touch ? "xl" : "sm";
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">Close #{props.target.item.number}</p>
      <Textarea
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="How it ended (needed for Won't do)"
        aria-label="How it ended"
        maxLength={1000}
        className={props.touch ? "min-h-11" : undefined}
      />
      <div className="grid grid-cols-2 gap-1.5">
        <Button size={size} disabled={busy} onClick={() => void close("done")}>
          <CheckIcon /> Done
        </Button>
        <Button
          size={size}
          variant="outline"
          disabled={busy || !reason.trim()}
          onClick={() => void close("wontdo")}
        >
          <BanIcon /> Won't do
        </Button>
      </div>
    </div>
  );
}

/** A "Close" button opening the close form in a popover (web). */
export function ItemClosePopover(props: {
  readonly target: Pick<StatusTarget, "threadId" | "item">;
  readonly size?: "xs" | "sm";
  readonly onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button size={props.size ?? "xs"} variant="outline">
            <CircleCheckBigIcon /> Close
          </Button>
        }
      />
      <PopoverPopup align="end" width="md" padding="compact">
        {open ? (
          <CloseItemForm
            target={props.target}
            touch={false}
            onDone={() => {
              setOpen(false);
              props.onClosed?.();
            }}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/** The item card's chip, opening the picker in a popover. */
export function ItemStatusPopover(props: { readonly target: StatusTarget }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Status: ${pillLabel(props.target.move, props.target.wontDo)}. Change it`}
        render={
          <button
            type="button"
            className="cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
          />
        }
      >
        <StatusPill move={props.target.move} wontDo={props.target.wontDo ?? null} />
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
  /** Open straight on the close form. */
  readonly closing?: boolean;
}): ReactElement {
  const { target } = props;
  const [closing, setClosing] = useState(false);
  const done = () => {
    props.onSaved?.();
    props.onClose();
  };
  const showClose = (closing || props.closing === true) && target?.move !== "done";
  return (
    <Sheet
      open={target !== null}
      onOpenChange={(open) => {
        if (open) return;
        setClosing(false);
        props.onClose();
      }}
    >
      <SheetPopup side="bottom" showCloseButton={false} className="max-h-[88dvh]">
        {target ? (
          <div className="flex min-h-0 flex-col overflow-y-auto pb-safe scrollbar-gutter-both">
            <div className="flex flex-col gap-3 p-4">
              <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30" />
              <div className="flex items-start gap-2">
                <SheetTitle className="min-w-0 flex-1">
                  #{target.item.number} {target.item.title}
                </SheetTitle>
                <StatusPill move={target.move} wontDo={target.wontDo ?? null} changeable={false} />
              </div>
              {showClose ? (
                <CloseItemForm target={target} touch onDone={done} />
              ) : (
                <>
                  <StatusChoices target={target} touch onDone={done} />
                  {target.move === "done" ? null : (
                    <Button variant="outline" size="xl" onClick={() => setClosing(true)}>
                      <CircleCheckBigIcon /> Close it: Done or Won't do
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
