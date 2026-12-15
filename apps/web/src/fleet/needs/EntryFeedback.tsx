import { ChevronLeftIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { changeWorkItems } from "../workItems/workItemsStore";
import { timeAgo } from "../workItems/workItems";
import { type FeedbackKind, feedbackBody, historyLine, kindsFor } from "./entryFeedback.logic";
import type { HistoryEvent } from "./needsData";

/** An entry Feedback can be given on: its chat, stable id, question and choices. */
export interface FeedbackTarget {
  readonly threadId: string;
  readonly entryId?: string | undefined;
  readonly text: string;
  readonly options: ReadonlyArray<string>;
  readonly chatAsk?: string | undefined;
}

/**
 * Fleet fork: the Feedback sub-screen (flag 84ca802419d4), opened only from an entry's one
 * Feedback button: Respond, Enough to decide but could be better, or Fix this option.
 */
export function EntryFeedback(props: {
  readonly entry: FeedbackTarget;
  readonly onBack: () => void;
  readonly onSent: () => void;
  /** Answers the entry with a choice: "could be better" can decide it in the same send. */
  readonly onDecide?: ((choice: string) => Promise<unknown>) | undefined;
}) {
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [option, setOption] = useState<string | null>(null);
  const [decision, setDecision] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const kinds = kindsFor(props.entry);
  const picked = kinds.find((entry) => entry.kind === kind) ?? null;
  const built = feedbackBody({ entryId: props.entry.entryId, kind, text, option });
  const onDecide = props.onDecide;
  const canDecide = kind === "better" && onDecide !== undefined && props.entry.options.length > 0;
  const deciding = canDecide && decision !== null ? decision : null;
  const send = () => {
    if (!("body" in built) || busy) return;
    setBusy(true);
    void changeWorkItems(props.entry.threadId, built.body)
      .then(() => (deciding !== null && onDecide ? onDecide(deciding) : undefined))
      .then(() => {
        toastManager.add({
          type: "success",
          title:
            kind === "fix"
              ? "Sent back to the agent to rewrite"
              : deciding !== null
                ? `Feedback sent; answered "${deciding}"`
                : "Feedback sent",
        });
        props.onSent();
      })
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: "Feedback didn't send",
          description: error instanceof Error ? error.message : String(error),
        }),
      )
      .finally(() => setBusy(false));
  };
  return (
    <section aria-label="Feedback" className="flex flex-col gap-3" data-entry-feedback>
      <div className="flex items-center gap-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Back to the question"
          onClick={props.onBack}
        >
          <ChevronLeftIcon />
        </Button>
        <h2 className="flex items-center gap-1.5 text-base font-semibold">
          <MessageSquareIcon className="size-4" /> Feedback
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">{props.entry.text}</p>
      <div className="flex flex-col gap-2" role="radiogroup" aria-label="Kind of feedback">
        {kinds.map((entry) => (
          <button
            key={entry.kind}
            type="button"
            role="radio"
            aria-checked={kind === entry.kind}
            onClick={() => {
              setKind(entry.kind);
              if (entry.kind !== "fix") setOption(null);
              if (entry.kind !== "better") setDecision(null);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-start rounded-xl border-2 px-3 py-2 text-left",
              kind === entry.kind ? "border-primary bg-primary/10" : "border-border bg-card",
            )}
          >
            <span className="text-sm font-medium">{entry.label}</span>
            <span className="text-xs text-muted-foreground">{entry.hint}</span>
          </button>
        ))}
      </div>
      {kind === "fix" ? (
        <div
          className="flex flex-col gap-1.5"
          role="radiogroup"
          aria-label="The choice that's wrong"
        >
          <span className="text-xs font-medium text-muted-foreground">Which choice is wrong?</span>
          <div className="flex flex-wrap gap-1.5">
            {props.entry.options.map((choice) => (
              <Button
                key={choice}
                size="sm"
                role="radio"
                aria-checked={option === choice}
                variant={option === choice ? "default" : "outline"}
                onClick={() => setOption(choice)}
              >
                {choice}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {canDecide ? (
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Your decision">
          <span className="text-xs font-medium text-muted-foreground">
            Your decision (optional): it goes with the feedback
          </span>
          <div className="flex flex-wrap gap-1.5">
            {props.entry.options.map((choice) => (
              <Button
                key={choice}
                size="sm"
                role="radio"
                aria-checked={decision === choice}
                variant={decision === choice ? "default" : "outline"}
                onClick={() => setDecision(decision === choice ? null : choice)}
              >
                {choice}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {picked ? (
        <Textarea
          value={text}
          rows={3}
          placeholder={picked.placeholder}
          aria-label={picked.placeholder}
          onChange={(event) => setText(event.target.value)}
        />
      ) : null}
      <div className="flex items-center gap-2">
        <Button disabled={busy || !("body" in built)} onClick={send}>
          {kind === "fix"
            ? "Send back to rewrite"
            : deciding !== null
              ? "Send feedback and decide"
              : "Send feedback"}
        </Button>
        {"missing" in built && kind ? (
          <span className="text-xs text-muted-foreground">{built.missing}</span>
        ) : null}
      </div>
    </section>
  );
}

/** Fleet fork: the tag on an entry Rigo sent back with Fix this option. */
export function RewritingTag() {
  return (
    <span className="shrink-0 rounded-full bg-warning/15 px-1.5 text-2xs leading-4 font-medium text-warning-foreground">
      Being rewritten
    </span>
  );
}

/** Fleet fork: an entry's history, folded under one line. */
export function EntryHistoryList(props: {
  readonly history: ReadonlyArray<HistoryEvent>;
  readonly now: Date;
}) {
  if (props.history.length === 0) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">History ({props.history.length})</summary>
      <ol className="mt-1 flex flex-col gap-0.5 ps-1">
        {props.history.map((event) => (
          <li key={`${event.at}-${event.what}-${event.kind ?? ""}-${event.text ?? ""}`}>
            <span className="tabular-nums">{timeAgo(event.at, props.now)}</span> ·{" "}
            {historyLine(event)}
          </li>
        ))}
      </ol>
    </details>
  );
}
