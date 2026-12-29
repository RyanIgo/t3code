import { useReleaseFlag } from "../releaseFlags";
import { Tip } from "../TipButton";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";

/** #6: the chat moved on since this was raised; its agent is asked to confirm or clear it. */
export function MaybeSettledTag() {
  const asked = useReleaseFlag(ONE_COUNT_FLAG);
  const tag = (
    <span className="rounded-full bg-muted px-1.5 text-2xs font-medium whitespace-nowrap text-muted-foreground">
      {asked ? "Answered elsewhere?" : "may be settled"}
    </span>
  );
  return asked ? (
    <Tip tip="The chat moved on after this was asked; it may already be answered. Its agent is checking.">
      {tag}
    </Tip>
  ) : (
    tag
  );
}
