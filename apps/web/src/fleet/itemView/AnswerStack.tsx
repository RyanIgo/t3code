import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { failToast } from "../phoneNow/phoneParts";
import { FeedbackForm } from "../ticketView/FeedbackForm";
import { recordDraft } from "../ticketView/recordDraft";
import { ResponseArea } from "../ticketView/ResponseArea";
import {
  type Draft,
  draftChoices,
  draftState,
  FAIL,
  NEEDS_CHANGES,
  FEEDBACK_SHORTS,
  feedbackChange,
  NO_DRAFT,
  SKIP,
  takesWords,
  type WaitingAsk,
} from "../ticketView/waiting.logic";
import type { AskButton } from "../ticketView/askButton.logic";
import { WaitingBlock } from "../ticketView/WaitingBlock";
import { WriteBox } from "../ticketView/WriteBox";
import { changeWorkItems } from "../workItems/workItemsStore";
import { ReviewLead } from "./Testing";

/** An ask he can answer here; a chat stopped on a prompt of its own is answered in that chat. */
const answerable = (ask: WaitingAsk) => ask.need?.chatWaiting === undefined;

/** Records the drafts in order and stops at the first that fails; what went stays recorded. */
async function recordAll(
  threadId: string,
  asks: ReadonlyArray<WaitingAsk>,
  drafts: ReadonlyMap<string, Draft>,
  onRecorded: (key: string) => void,
): Promise<{ readonly sent: number; readonly error: unknown }> {
  let sent = 0;
  try {
    for (const ask of asks) {
      // One at a time: each write changes the item the next one is read against.
      await recordDraft(threadId, ask, drafts.get(ask.key) ?? NO_DRAFT);
      sent += 1;
      onRecorded(ask.key);
    }
    return { sent, error: null };
  } catch (error) {
    return { sent, error };
  }
}

/**
 * Fleet fork: everything an item waits on Rigo for, in one place above where he answers: the one
 * in focus in full, the rest a line each. He picks on as many as he likes and one Send records
 * them; what he left alone stays open.
 */
export function AnswerStack(props: {
  readonly asks: ReadonlyArray<WaitingAsk>;
  readonly turn: number;
  readonly onFocus: (key: string | null) => void;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly phone: boolean;
  /** The plain message box, for when he wants to say something else first. */
  readonly box: ReactNode;
  readonly onOpenScreen?: ((url: string) => void) | undefined;
  readonly onScreenshot?: (() => Promise<string | null>) | undefined;
  readonly onSaved?: (() => Promise<unknown>) | undefined;
  readonly renderUnderAsk?: ((ask: WaitingAsk) => ReactNode) | undefined;
  /** In the page's one scroll (the item view's ask first): no scroll box of its own. */
  readonly flow?: boolean;
  /** Under the item screen's Waiting on you heading (the one work screen). */
  readonly inSlot?: boolean;
  /** The button each ask leads with, when it has one. */
  readonly buttonOf?: ((ask: WaitingAsk) => AskButton | null) | undefined;
}) {
  const { asks, turn, threadId, phone } = props;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const [busy, setBusy] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const ask = asks[turn]!;
  const states = asks.map((entry) => ({ entry, state: draftState(entry, drafts.get(entry.key)) }));
  const ready = states.filter(({ state }) => state === "ready").map(({ entry }) => entry);
  const unfinished = states.find(({ state }) => state !== "ready" && state !== "empty");
  const put = (key: string, change: (draft: Draft) => Draft) =>
    setDrafts((all) => new Map(all).set(key, change(all.get(key) ?? NO_DRAFT)));
  const send = async () => {
    const { sent, error } = await recordAll(threadId, ready, drafts, (key) =>
      setDrafts((all) => new Map([...all].filter(([other]) => other !== key))),
    );
    if (sent > 0) {
      await props.onSaved?.();
      toastManager.add({
        type: "success",
        title: sent === 1 ? "Sent. The agent has it." : `${sent} answers sent.`,
      });
    }
    if (error) failToast(error);
    else props.onFocus(null);
  };
  const press = () => {
    if (busy || ready.length === 0 || unfinished) return;
    setBusy(true);
    void send()
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const others = asks.filter((entry) => entry !== ask);
  return (
    <div
      className={cn(
        props.flow
          ? "flex shrink-0 flex-col border-b bg-background"
          : "flex max-h-[60%] min-h-0 flex-col border-t bg-background",
        !props.flow && phone && "max-h-[68%]",
        !props.flow && phone && "group-has-[textarea:focus]/item:max-h-[80%]",
      )}
    >
      <div
        className={cn(
          "flex flex-col gap-2 px-2.5 pt-2.5 *:last:mb-2.5",
          !props.flow && "min-h-0 flex-1 overflow-y-auto",
        )}
      >
        <WaitingBlock
          key={ask.key}
          ask={ask}
          turn={turn}
          count={asks.length}
          inSlot={props.inSlot === true}
          onNext={() => props.onFocus(asks[(turn + 1) % asks.length]?.key ?? null)}
          choicesBelow={answerable(ask)}
          environmentId={props.environmentId}
          phone={phone}
          onOpenScreen={props.onOpenScreen}
          button={props.buttonOf?.(ask) ?? null}
          lead={
            ask.kind === "test" && ask.item ? (
              <ReviewLead
                item={ask.item}
                judge={ask.card?.judge ?? null}
                cantShow={ask.card?.cantShow ?? null}
              />
            ) : null
          }
        >
          {answerable(ask) ? (
            <AskForm
              key={ask.key}
              ask={ask}
              threadId={threadId}
              draft={drafts.get(ask.key) ?? NO_DRAFT}
              onDraft={(change) => put(ask.key, change)}
              onSend={press}
              onScreenshot={props.onScreenshot}
              onSaved={props.onSaved}
            />
          ) : (
            <ResponseArea ask={ask} threadId={threadId} />
          )}
          {props.renderUnderAsk?.(ask)}
        </WaitingBlock>
        {others.length > 0 ? (
          <section aria-label="Also waiting" className="flex flex-col">
            <p className="px-1 py-1 text-xs font-semibold text-muted-foreground">
              {others.length} more waiting
            </p>
            {others.map((entry) => (
              <OtherAsk
                key={entry.key}
                ask={entry}
                draft={drafts.get(entry.key)}
                onOpen={() => props.onFocus(entry.key)}
              />
            ))}
          </section>
        ) : null}
      </div>
      <footer className="flex shrink-0 flex-col gap-2 border-t px-3 py-2">
        {messaging ? (
          <>
            {props.box}
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              onClick={() => setMessaging(false)}
            >
              Back to the question
            </Button>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setMessaging(true)}>
              Message the agent
            </Button>
            <span className="min-w-0 flex-1 text-end text-xs text-muted-foreground">
              {unfinished?.state.replace("Pass or Fail", "Pass or Needs changes")}
            </span>
            <Button
              size="sm"
              disabled={busy || ready.length === 0 || unfinished !== undefined}
              onClick={press}
            >
              {ready.length > 1 ? `Send ${ready.length} answers` : "Send"}
            </Button>
          </div>
        )}
      </footer>
    </div>
  );
}

/** One ask waiting its turn, in a line, with what he picked for it. */
function OtherAsk(props: {
  readonly ask: WaitingAsk;
  readonly draft: Draft | undefined;
  readonly onOpen: () => void;
}) {
  const { ask, draft } = props;
  const picked = draftState(ask, draft) === "ready";
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md px-1 text-start hover:bg-muted/60"
    >
      {picked ? (
        <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
      ) : (
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{ask.ask}</span>
      <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
        {picked
          ? (draft?.choice ?? draft?.text)
          : ask.skipped
            ? "put off"
            : ask.kind === "test"
              ? "your review"
              : ask.kind === "question"
                ? "a question"
                : null}
      </span>
    </button>
  );
}

/** His answer to the ask in focus: a pick, his own words, or both; or feedback on how it's asked. */
function AskForm(props: {
  readonly ask: WaitingAsk;
  readonly threadId: string;
  readonly draft: Draft;
  readonly onDraft: (change: (draft: Draft) => Draft) => void;
  readonly onSend: () => void;
  readonly onScreenshot?: (() => Promise<string | null>) | undefined;
  readonly onSaved?: (() => Promise<unknown>) | undefined;
}) {
  const { ask, draft, onDraft } = props;
  const [feedback, setFeedback] = useState(false);
  const canFeedback = feedbackChange(ask, FEEDBACK_SHORTS[0]!, "") !== null;
  if (feedback)
    return (
      <FeedbackForm
        onCancel={() => setFeedback(false)}
        onSend={async (short, note) => {
          const change = feedbackChange(ask, short, note);
          if (!change) return;
          await changeWorkItems(props.threadId, change);
          await props.onSaved?.();
          toastManager.add({ type: "success", title: "Feedback sent. This stays open." });
          setFeedback(false);
        }}
      />
    );
  const canSkip = ask.kind === "question" && ask.card !== null && !ask.skipped;
  // Putting it off has its own button below, so a choice that says the same isn't listed twice.
  const choices = draftChoices(ask).filter((choice) => !(canSkip && /^skip\b/i.test(choice.label)));
  const test = ask.kind === "test";
  const pick = (label: string) =>
    onDraft((was) => ({ ...was, choice: was.choice === label ? null : label }));
  const more = (
    <>
      {canSkip ? (
        <Button
          type="button"
          size="sm"
          variant={draft.choice === SKIP ? "secondary" : "ghost"}
          aria-pressed={draft.choice === SKIP}
          onClick={() => pick(SKIP)}
        >
          {SKIP}
        </Button>
      ) : null}
      {canFeedback ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => setFeedback(true)}>
          Feedback
        </Button>
      ) : null}
    </>
  );
  return (
    <div className="flex flex-col gap-2">
      {choices.length > 0 ? (
        <div
          role="group"
          aria-label="Your answer"
          className={cn(
            "grid gap-1.5",
            test ? "grid-cols-2" : "grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]",
          )}
        >
          {choices.map((choice) => {
            const on = draft.choice === choice.label;
            return (
              <button
                key={choice.label}
                type="button"
                aria-pressed={on}
                onClick={() => pick(choice.label)}
                className={cn(
                  "flex min-h-9 min-w-0 cursor-pointer items-start gap-2 rounded-md border bg-background px-2.5 py-1.5 text-start hover:bg-muted/50",
                  test && "items-center",
                  on && "border-primary bg-primary/8 hover:bg-primary/8",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                    test && "mt-0",
                    on && "border-primary bg-primary text-primary-foreground",
                  )}
                >
                  {on ? <CheckIcon className="size-3" /> : null}
                </span>
                <span className="min-w-0">
                  <span className="font-semibold">
                    {test && choice.label === FAIL ? NEEDS_CHANGES : choice.label}
                  </span>
                  {choice.rec ? (
                    <span className="ms-2 rounded-full bg-primary/10 px-1.5 py-px text-2xs font-semibold whitespace-nowrap text-primary">
                      Agent's pick
                    </span>
                  ) : null}
                  {choice.does ? (
                    <span className="block text-xs text-muted-foreground">{choice.does}</span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {takesWords(ask) ? (
        <WriteBox
          rows={1}
          pictures={test || (ask.card === null && ask.need === null)}
          label={test ? "What to change" : choices.length > 0 ? "Add a comment" : "Your answer"}
          placeholder={
            draft.choice === FAIL
              ? "What should change? A pasted screenshot helps."
              : choices.length > 0
                ? test
                  ? "A note (Needs changes needs one)"
                  : "A comment, or your own answer"
                : "Your answer, in your own words"
          }
          draft={{
            value: draft,
            update: (change) => onDraft((was) => ({ ...was, ...change(was) })),
          }}
          onSend={async () => props.onSend()}
          onScreenshot={props.onScreenshot}
        >
          {more}
        </WriteBox>
      ) : (
        <div className="flex justify-end gap-1.5">{more}</div>
      )}
    </div>
  );
}
