import { BanIcon, CheckIcon, ChevronDownIcon, CircleCheckBigIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";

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
import { useTouchScreen } from "../touch/ipad";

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
  /** Untested checks: Rigo's move reads "Ready to test" while there are any (#61). */
  readonly toTest?: number;
  /** The pill as what is really happening reads it (liveState.ts); the picker still uses `move`. */
  readonly shown?: { readonly label: string; readonly move: ItemMove } | null;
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
  readonly toTest?: number | undefined;
  readonly size?: "compact" | "touch";
  readonly changeable?: boolean;
  readonly className?: string;
  /** Text in place of the whose-move label (the tone follows `move`). */
  readonly label?: string | undefined;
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
      {props.label ?? pillLabel(props.move, props.wontDo, props.toTest)}
      {props.changeable === false ? null : <ChevronDownIcon className="size-3 opacity-70" />}
    </span>
  );
}

/**
 * Sends a status change. The item moves at once in every view of this chat (the store's
 * optimistic update), so the picker closes straight away; a refusal puts it back with a toast.
 */
export function sendItemStatus(
  target: Pick<StatusTarget, "threadId" | "item">,
  body: {
    readonly status: ItemStatus;
    readonly outcome?: "done" | "wontdo";
    readonly reason?: string;
  },
  success: string | null,
): Promise<boolean> {
  return changeWorkItems(target.threadId, {
    op: "status",
    item: target.item.id,
    status: body.status,
    ...(body.outcome ? { outcome: body.outcome } : {}),
    ...(body.reason ? { reason: body.reason } : {}),
  }).then(
    () => {
      if (success) toastManager.add({ type: "success", title: success });
      return true;
    },
    (error: unknown) => {
      toastManager.add({
        type: "error",
        title: `Couldn't change #${target.item.number}; it's back as it was`,
        description: error instanceof Error ? error.message : String(error),
      });
      return false;
    },
  );
}

/** The choices and the note; calls onDone as soon as the change is sent. */
function StatusChoices(props: {
  readonly target: StatusTarget;
  readonly touch: boolean;
  readonly onDone: () => void;
}) {
  const { target } = props;
  const current = currentChoice(target.status, target.move);
  const [picked, setPicked] = useState<ItemStatus | null>(current);
  const [note, setNote] = useState("");
  const choice = STATUS_CHOICES.find((entry) => entry.status === picked) ?? null;
  const missing = choice?.needsReason === true && note.trim() === "";
  const unchanged = picked === current && note.trim() === "";
  const save = () => {
    if (!choice || missing || unchanged) return;
    void sendItemStatus(target, { status: choice.status, reason: note.trim() }, null);
    props.onDone();
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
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
        disabled={!choice || missing || unchanged}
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
  const close = (outcome: "done" | "wontdo") => {
    if (outcome === "wontdo" && !reason.trim()) return;
    void sendItemStatus(
      props.target,
      { status: "done", outcome, reason: reason.trim() },
      `#${props.target.item.number} closed${outcome === "wontdo" ? " as won't do" : ""}`,
    );
    props.onDone();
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
        <Button size={size} onClick={() => close("done")}>
          <CheckIcon /> Done
        </Button>
        <Button
          size={size}
          variant="outline"
          disabled={!reason.trim()}
          onClick={() => close("wontdo")}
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
export function ItemStatusPopover(props: {
  readonly target: StatusTarget;
  /** After a change is sent (the card keeps this item open when it moves in the list). */
  readonly onChanged?: (() => void) | undefined;
  /** Shown above the choices (the slim card's step trail). */
  readonly trail?: ReactNode;
  /** A list row's pill keeps its size: the row itself is the finger's target. */
  readonly compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // A finger-sized pill and choices on a touch screen.
  const touch = useTouchScreen();
  const fingerPill = touch && props.compact !== true;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Status: ${props.target.shown?.label ?? pillLabel(props.target.move, props.target.wontDo, props.target.toTest)}. Change it`}
        render={
          <button
            type="button"
            className="cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
          />
        }
      >
        <StatusPill
          move={props.target.shown?.move ?? props.target.move}
          wontDo={props.target.wontDo ?? null}
          toTest={props.target.toTest}
          label={props.target.shown?.label}
          {...(fingerPill ? { size: "touch" as const } : {})}
        />
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" padding="compact">
        {open && props.trail ? props.trail : null}
        {open ? (
          <StatusChoices
            target={props.target}
            touch={touch}
            onDone={() => {
              setOpen(false);
              props.onChanged?.();
            }}
          />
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
  // The item whose close form was opened from the picker. It is reset on every save: the parent
  // closes the sheet itself, so onOpenChange doesn't run, and a kept flag opened the next sheet
  // (even for this item, reopened) on the close form instead of the status choices (#7).
  const [closingFor, setClosingFor] = useState<string | null>(null);
  const closing = target !== null && closingFor === target.item.id;
  const done = () => {
    setClosingFor(null);
    props.onSaved?.();
    props.onClose();
  };
  const showClose = (closing || props.closing === true) && target?.move !== "done";
  return (
    <Sheet
      open={target !== null}
      onOpenChange={(open) => {
        if (open) return;
        setClosingFor(null);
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
                <StatusPill
                  move={target.move}
                  wontDo={target.wontDo ?? null}
                  toTest={target.toTest}
                  changeable={false}
                />
              </div>
              {showClose ? (
                <CloseItemForm target={target} touch onDone={done} />
              ) : (
                <>
                  <StatusChoices target={target} touch onDone={done} />
                  {target.move === "done" ? null : (
                    <Button
                      variant="outline"
                      size="xl"
                      onClick={() => setClosingFor(target.item.id)}
                    >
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

/**
 * #10: the "Agent on it" mark: the agent has these, nothing for Rigo to do. It pulses while the
 * chat is working, when the screen knows (the Review window does; the phone list shows it still).
 */
export function AgentDot(props: { readonly working?: boolean }) {
  return (
    <span
      role="img"
      aria-label={props.working ? "The agent is working now" : "The agent is on these"}
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        props.working ? "animate-pulse bg-info" : "bg-muted-foreground/70",
      )}
    />
  );
}
