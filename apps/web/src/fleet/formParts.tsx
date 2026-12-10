import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";

/**
 * Fleet fork (#99): a labelled field of a fleet form. "heading" puts a small caps heading over it
 * (the new-ticket form); "label" wraps it in a muted label (the steer sheet).
 */
export function Field(props: {
  readonly label: string;
  readonly look?: "heading" | "label";
  readonly children: ReactNode;
}) {
  if (props.look === "label")
    return (
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {props.label}
        {props.children}
      </label>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {props.label}
      </span>
      {props.children}
    </div>
  );
}

/** #99: a section folded under its title until tapped; `touch` gives it a phone-sized row. */
export function Folded(props: {
  readonly title: string;
  readonly touch?: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 px-3 text-left text-sm font-medium",
          props.touch ? "min-h-11" : "min-h-9",
        )}
      >
        <ChevronRightIcon className={cn("size-4 transition-transform", open && "rotate-90")} />
        {props.title}
      </button>
      {open ? <div className="flex flex-col gap-1 px-3 pb-3 text-sm">{props.children}</div> : null}
    </div>
  );
}
