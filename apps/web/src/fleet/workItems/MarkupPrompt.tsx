import { Button } from "~/components/ui/button";

/** Asked on Send or Create when a markup is still open on the right and hasn't been sent. */
export function MarkupPrompt(props: {
  readonly target: string;
  readonly onAttach: () => void;
  readonly onSkip: () => void;
}) {
  return (
    <div
      role="alert"
      className="mt-1.5 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs"
    >
      <div className="mb-1.5 font-medium">Your markup on the right isn't attached yet.</div>
      <div className="flex gap-1.5">
        <Button size="xs" onClick={props.onAttach}>
          Attach it to {props.target}
        </Button>
        <Button size="xs" variant="outline" onClick={props.onSkip}>
          Leave it out
        </Button>
      </div>
    </div>
  );
}
