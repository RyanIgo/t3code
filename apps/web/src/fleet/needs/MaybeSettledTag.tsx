import { Tip } from "../TipButton";

/** #6: the chat moved on since this was raised; its agent is asked to confirm or clear it. */
export function MaybeSettledTag() {
  return (
    <Tip tip="The chat moved on after this was asked; it may already be answered. Its agent is checking.">
      <span className="rounded-full bg-muted px-1.5 text-2xs font-medium whitespace-nowrap text-muted-foreground">
        Answered elsewhere?
      </span>
    </Tip>
  );
}
