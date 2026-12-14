import { MessageCircleQuestionIcon, SendIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";

import { Linked } from "./LinkedText";
import { agentAsksLine, type ItemComment, openAgentAsks, type WorkItem } from "./workItems";

/** What "Skip / decide later" sends: the hub keeps the question open, it is not a decision (#75). */
const SKIP_ANSWER = "Skip / decide later";

/**
 * #90: the pinned Agent asks entry, beside Deploys at the top of a chat's Work Items: an agent's
 * questions that aren't about one item ("push to production?").
 */
export function AgentAsksRow(props: {
  readonly asks: WorkItem | null;
  readonly active: boolean;
  readonly onSelect: () => void;
  /** The phone's list: taller, rounder, like its item rows. */
  readonly phone?: boolean;
}) {
  const open = openAgentAsks(props.asks).length;
  return (
    <button
      type="button"
      onClick={props.onSelect}
      aria-current={props.active}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 border bg-background text-left hover:border-foreground/25",
        props.phone ? "min-h-11 rounded-xl bg-card px-3 py-2" : "mb-2 rounded-lg px-2.5 py-2",
        open > 0 && "border-l-4 border-l-guest",
        props.active && "border-primary ring-1 ring-primary",
      )}
    >
      <MessageCircleQuestionIcon className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Agent asks</span>
        <span className="block truncate text-2xs text-muted-foreground">
          {agentAsksLine(props.asks)}
        </span>
      </span>
      {open > 0 ? (
        <span className="rounded-full bg-warning/15 px-1.5 text-2xs text-warning">answer</span>
      ) : null}
    </button>
  );
}

/** One open question: its choices, Skip / decide later, or an answer in words. */
export function AskCard(props: {
  readonly question: ItemComment;
  readonly onAnswer: (answer: string) => Promise<void>;
}) {
  const { question } = props;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const answer = (value: string) => {
    if (!value.trim() || busy) return;
    setBusy(true);
    void props
      .onAnswer(value.trim())
      .then(() => setText(""))
      .finally(() => setBusy(false));
  };
  const choices = question.options.some((option) => /^\s*(skip\b|decide later\b)/i.test(option))
    ? question.options
    : [...question.options, SKIP_ANSWER];
  return (
    <li className="rounded-lg border border-l-4 border-l-warning bg-background px-3 py-2">
      <div className="text-sm">
        <Linked text={question.text} />
      </div>
      {question.skipped ? (
        <div className="mt-0.5 text-xs text-muted-foreground">
          Skipped for now: still open until you answer.
        </div>
      ) : null}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {choices.map((option) => (
          <Button
            key={option}
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => answer(option)}
          >
            {option}
          </Button>
        ))}
      </div>
      <form
        className="mt-1.5 flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          answer(text);
        }}
      >
        <Input
          size="sm"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Or tell the agent something else"
          aria-label="Your answer in words"
        />
        <Button size="xs" type="submit" disabled={busy || !text.trim()} aria-label="Send answer">
          <SendIcon />
        </Button>
      </form>
    </li>
  );
}

/**
 * #90: the Agent asks view: the open questions with the same answer buttons as anywhere else,
 * helper questions the dev thread still has, and Rigo's decisions there (newest first).
 */
export function AgentAsksView(props: {
  readonly asks: WorkItem | null;
  readonly onAnswer: (question: string, answer: string) => Promise<void>;
  readonly phone?: boolean;
}) {
  const open = openAgentAsks(props.asks);
  const comments = props.asks?.comments ?? [];
  const withDev = comments.filter(
    (c) => c.kind === "question" && c.answer === null && c.withdrawnAt === null && c.withDev,
  );
  const decided = comments.filter((c) => c.kind === "decided").toReversed();
  const earlier = comments
    .filter((c) => c.kind === "question" && c.answer !== null)
    .toReversed()
    .slice(0, 10);
  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col gap-3 text-sm",
        !props.phone &&
          "overflow-y-auto rounded-xl border border-t-4 border-t-primary bg-background p-3.5",
      )}
    >
      <div>
        <div className="flex items-center gap-2">
          <MessageCircleQuestionIcon className="size-5 text-primary" />
          <h2 className="text-base font-semibold">Agent asks</h2>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Questions from this chat&apos;s agents that aren&apos;t about one item. Your answer is
          recorded as a decision; Skip keeps the question open.
        </p>
      </div>
      <section>
        <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
          Open for you
        </h3>
        {open.length === 0 ? (
          <p className="text-muted-foreground">Nothing waiting on you here.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {open.map((question) => (
              <AskCard
                key={question.id}
                question={question}
                onAnswer={(answer) => props.onAnswer(question.id, answer)}
              />
            ))}
          </ul>
        )}
      </section>
      {withDev.length > 0 ? (
        <section>
          <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
            With the dev thread
          </h3>
          <ul className="flex flex-col gap-1.5">
            {withDev.map((question) => (
              <li
                key={question.id}
                className="rounded-lg border border-dashed px-3 py-2 text-muted-foreground"
              >
                <Linked text={question.text} />
                <div className="text-xs">
                  A helper asked; the dev thread answers or brings it to you.
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {decided.length > 0 ? (
        <section>
          <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
            Decided
          </h3>
          <ul className="flex flex-col gap-1.5">
            {decided.map((entry) => (
              <li
                key={entry.id}
                className="rounded-lg border border-l-4 border-success/30 border-l-success bg-success/5 px-3 py-2"
              >
                <Linked text={entry.text} />
                <div className="text-xs text-muted-foreground">
                  {new Date(entry.at).toLocaleString()}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {earlier.length > 0 && decided.length === 0 ? (
        <section>
          <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
            Answered
          </h3>
          <ul className="flex flex-col gap-1.5">
            {earlier.map((question) => (
              <li key={question.id} className="rounded-lg border px-3 py-2 text-muted-foreground">
                <Linked text={question.text} /> → {question.answer?.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
