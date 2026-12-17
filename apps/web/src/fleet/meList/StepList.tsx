import * as Schema from "effect/Schema";
import { ExternalLinkIcon } from "lucide-react";
import { useId } from "react";

import { Checkbox } from "~/components/ui/checkbox";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

import { linkLabel } from "../workItems/LinkedText";
import { stepKey, stepUrl, type TickedSteps, toggleStep } from "./meList.logic";

const Ticked = Schema.Record(Schema.String, Schema.Array(Schema.String));
const NONE: TickedSteps = {};

/**
 * What an ask wants Rigo to do (a token, a DNS record, a setting) as a numbered checklist with
 * its links. Ticks are his own place-keeping: kept in this browser, never sent.
 */
export function StepList(props: {
  readonly entry: string;
  readonly steps: ReadonlyArray<{ readonly text: string; readonly url?: string | undefined }>;
}) {
  const [ticked, setTicked] = useLocalStorage<TickedSteps, TickedSteps>(
    "t3-fleet:ask-steps",
    NONE,
    Ticked,
  );
  const id = useId();
  const done = ticked[props.entry] ?? [];
  const steps = props.steps.map((step, index) => ({ ...step, index, key: stepKey(step, index) }));
  const left = steps.filter((step) => !done.includes(step.key)).length;
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted/50 px-2.5 py-2">
      <span className="text-2xs font-semibold text-muted-foreground">
        {left === 0 ? "All steps ticked" : `${left} of ${steps.length} steps left`}
      </span>
      <ol aria-label="Steps" className="flex flex-col gap-1.5">
        {steps.map((step) => {
          const url = stepUrl(step.url);
          const on = done.includes(step.key);
          return (
            <li key={step.key} className="flex items-start gap-2 text-sm leading-snug">
              <Checkbox
                id={`${id}-${step.index}`}
                checked={on}
                onCheckedChange={() => setTicked((all) => toggleStep(all, props.entry, step.key))}
              />
              <span className="min-w-0 flex-1">
                <label
                  htmlFor={`${id}-${step.index}`}
                  className={cn(
                    "cursor-pointer wrap-anywhere",
                    on && "text-muted-foreground line-through",
                  )}
                >
                  {step.index + 1}. {step.text}
                </label>
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex w-fit max-w-full items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
                  >
                    <span className="truncate">{linkLabel(url)}</span>
                    <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
