import { ChevronDownIcon, ChevronUpIcon, SquareTerminalIcon } from "lucide-react";

/** Fleet fork: the Review tab keeps a terminal show/hide bar at its bottom, open or not. */
export function ReviewTerminalToggle(props: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={props.open}
      onClick={props.onToggle}
      className="flex w-full shrink-0 cursor-pointer items-center gap-1.5 border-t border-border bg-background px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <SquareTerminalIcon aria-hidden className="size-3.5" />
      Terminal
      {props.open ? (
        <ChevronDownIcon aria-hidden className="ml-auto size-3.5" />
      ) : (
        <ChevronUpIcon aria-hidden className="ml-auto size-3.5" />
      )}
    </button>
  );
}
