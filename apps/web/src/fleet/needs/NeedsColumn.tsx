import {
  BellIcon,
  BellOffIcon,
  CheckIcon,
  InfoIcon,
  MessageSquareIcon,
  MonitorIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { ItemClosePopover } from "../workItems/ItemStatusPicker";
import { timeAgo } from "../workItems/workItems";
import { changeWorkItems } from "../workItems/workItemsStore";
import { MaybeSettledTag } from "./MaybeSettledTag";
import { NeedLinks } from "./NeedLinks";
import { NeedChoices, NeedRelease } from "./NeedTypeBadge";
import { EntryFeedback, EntryHistoryList, RewritingTag } from "./EntryFeedback";
import { ENTRY_HISTORY_FLAG } from "./entryFeedback.logic";
import { useReleaseFlag } from "../releaseFlags";
import { OpenNeedLink } from "./OpenNeedLink";
import {
  needsOfChat,
  clearReminder,
  needTag,
  NEED_TYPE_LABEL,
  reminderLink,
  reminderTag,
  type Need,
  answerNeed,
  needContext,
  needLink,
  snooze,
  snoozeTimes,
  type Reminder,
  refreshNeeds,
  useNeeds,
} from "./needsData";
import { useSeenOnScreen } from "./seenOnScreen";
import { Tip } from "../TipButton";

const fail = (error: unknown) =>
  toastManager.add({
    type: "error",
    title: "Couldn't send that",
    description: error instanceof Error ? error.message : String(error),
  });

function NeedRow(props: {
  readonly need: Need;
  readonly now: Date;
  /** Opens the item and its chat; left out where the list shouldn't leave the page (#38). */
  readonly onMoreInfo?: ((need: Need) => void) | undefined;
}) {
  const { need } = props;
  const [busy, setBusy] = useState(false);
  const [replying, setReplying] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const [reply, setReply] = useState("");
  // Entry history: one Feedback button opens its sub-screen in place of the row's answers.
  const history = useReleaseFlag(ENTRY_HISTORY_FLAG);
  const [feedback, setFeedback] = useState(false);
  const run = (work: Promise<unknown>) => {
    setBusy(true);
    void work
      .then(() => refreshNeeds())
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const answer = (text: string) => run(answerNeed(need, text));
  // #84, #87: the deployed notice is an FYI that clears once Rigo has actually seen it: the
  // page visible and the row on screen a few seconds. It stays until the list next refreshes,
  // so it doesn't vanish under his eyes.
  const rowRef = useRef<HTMLLIElement>(null);
  useSeenOnScreen(rowRef, need.deployed !== undefined, need.deployed, () => {
    if (need.deployed === undefined) return;
    void changeWorkItems(need.threadId, { op: "deploy-ack", deploy: need.deployed }).catch(
      () => undefined,
    );
  });
  return (
    <li
      ref={rowRef}
      className={cn(
        "rounded-lg border border-l-4 bg-background px-2.5 py-2 text-xs",
        need.urgent ? "border-l-destructive" : "border-l-warning",
      )}
    >
      <div className="flex items-center gap-1.5">
        <span
          className={cn(
            "rounded-full px-1.5 text-2xs font-semibold",
            need.urgent ? "bg-destructive/15 text-destructive" : "bg-warning/15 text-warning",
          )}
        >
          {needTag(need)}
        </span>
        {need.type ? (
          <span className="rounded-full bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
            {NEED_TYPE_LABEL[need.type]}
          </span>
        ) : null}
        {need.maybeSettled ? <MaybeSettledTag /> : null}
        {history && need.rewriting ? <RewritingTag /> : null}
        <span className="ms-auto text-2xs text-muted-foreground">
          {timeAgo(need.at, props.now)}
        </span>
      </div>
      <p className="mt-1 text-2xs leading-snug text-muted-foreground">{needContext(need)}</p>
      <p className="mt-0.5 text-sm leading-snug font-medium">{need.text}</p>
      <NeedRelease release={need.release} />
      {history && need.rewriting ? (
        <p className="mt-0.5 text-2xs leading-snug text-muted-foreground">
          Sent back to rewrite "{need.rewriting.option}": {need.rewriting.why}
        </p>
      ) : null}
      {need.why ? (
        <p className="mt-0.5 text-2xs leading-snug text-muted-foreground">Why: {need.why}</p>
      ) : null}
      {need.rec ? (
        <p className="mt-0.5 text-2xs leading-snug text-muted-foreground">
          Recommended: {need.rec}
        </p>
      ) : null}
      <NeedChoices choices={need.choices} changes={need.changes} alsoFrom={need.alsoFrom} />
      <NeedLinks links={need.links} />
      {feedback && need.entryId ? (
        <div className="mt-2 rounded-lg border bg-card p-2">
          <EntryFeedback
            entry={need}
            onBack={() => setFeedback(false)}
            onSent={() => {
              setFeedback(false);
              void refreshNeeds();
            }}
            onDecide={(choice) => answerNeed(need, choice)}
          />
        </div>
      ) : null}
      {history && need.history && !feedback ? (
        <div className="mt-1">
          <EntryHistoryList history={need.history} now={props.now} />
        </div>
      ) : null}
      <div className={cn("mt-1.5 flex flex-wrap gap-1", feedback && "hidden")}>
        {need.options.map((option) => (
          <Button key={option} size="xs" disabled={busy} onClick={() => answer(option)}>
            {option}
          </Button>
        ))}
        {need.kind === "issue" || need.stalled === true ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => answer("got it")}>
            <CheckIcon /> Got it
          </Button>
        ) : (need.item || need.chatAsk !== undefined) && need.batch === undefined ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => setReplying(!replying)}
          >
            Reply…
          </Button>
        ) : null}
        {need.chatAsk !== undefined ? (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => answer("got it")}>
            <CheckIcon /> Dismiss
          </Button>
        ) : null}
        {history && need.entryId ? (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setFeedback(true)}>
            <MessageSquareIcon /> Feedback
          </Button>
        ) : null}
        {need.chatWaiting === undefined ? (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setSnoozing(!snoozing)}>
            <BellOffIcon /> Snooze
          </Button>
        ) : null}
        {need.item ? (
          <ItemClosePopover
            target={{ threadId: need.threadId, item: need.item }}
            onClosed={() => void refreshNeeds()}
          />
        ) : null}
        <OpenNeedLink link={needLink(need)} />
        {props.onMoreInfo ? (
          <Tip tip="Open the item and its chat">
            <Button size="xs" variant="ghost" onClick={() => props.onMoreInfo?.(need)}>
              <InfoIcon /> More info
            </Button>
          </Tip>
        ) : null}
      </div>
      {snoozing && (need.item || need.chatAsk !== undefined || need.release !== undefined) ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {snoozeTimes(props.now).map((time) => (
            <Button
              key={time.label}
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setSnoozing(false);
                run(snooze({ need }, time.until));
              }}
            >
              {time.label}
            </Button>
          ))}
        </div>
      ) : null}
      {replying ? (
        <form
          className="mt-1.5 flex gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reply.trim()) return;
            setReplying(false);
            answer(reply.trim());
            setReply("");
          }}
        >
          <Input
            size="sm"
            autoFocus
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            placeholder="Your answer"
          />
          <Button size="xs" type="submit" disabled={busy || !reply.trim()}>
            Send
          </Button>
        </form>
      ) : null}
    </li>
  );
}

/** A reminder as the Need its More info opens (the item and its chat). */
const reminderNeed = (reminder: Reminder): Need | null =>
  reminder.threadId && reminder.itemId
    ? {
        id: reminder.key,
        threadId: reminder.threadId,
        environmentId: reminder.environmentId,
        chat: reminder.chat,
        app: reminder.app,
        item: { id: reminder.itemId, number: reminder.number ?? 0, title: reminder.title },
        kind: "issue",
        urgent: false,
        text: reminder.text,
        options: [],
        at: reminder.at,
      }
    : null;

/** "Remind me at my computer" from the phone (#8): one row, with More info and Clear. */
function ReminderRow(props: {
  readonly reminder: Reminder;
  readonly now: Date;
  readonly onMoreInfo?: ((need: Need) => void) | undefined;
}) {
  const { reminder } = props;
  const [busy, setBusy] = useState(false);
  const need = reminderNeed(reminder);
  return (
    <li className="rounded-lg border border-l-4 border-l-info bg-background px-2.5 py-2 text-xs">
      <div className="flex items-center gap-1.5">
        <span className="rounded-full bg-info/15 px-1.5 text-2xs font-semibold text-info-foreground">
          {reminderTag(reminder)}
        </span>
        <span className="ms-auto text-2xs text-muted-foreground">
          {timeAgo(reminder.at, props.now)}
        </span>
      </div>
      <p className="mt-1 text-sm leading-snug font-medium">{reminder.text}</p>
      <p className="mt-0.5 truncate text-2xs text-muted-foreground">
        {[
          reminder.chat ?? reminder.app,
          reminder.number !== null ? `#${reminder.number} ${reminder.title}` : reminder.title,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {need && props.onMoreInfo ? (
          <Button size="xs" variant="outline" onClick={() => props.onMoreInfo?.(need)}>
            <InfoIcon /> Open
          </Button>
        ) : null}
        <OpenNeedLink link={reminderLink(reminder)} />
        <Button
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void clearReminder(reminder.key)
              .catch(fail)
              .finally(() => setBusy(false));
          }}
        >
          <XIcon /> Clear
        </Button>
      </div>
    </li>
  );
}

/**
 * #38: Needs you in the Review window, folded to one alert ("3 need you") beside the chat's Work
 * Items. It opens a pop-up with every need, its answers, Snooze and Close; "Open item" (#58)
 * opens an entry's Work Item in a new tab, leaving this window as it is.
 */
export function NeedsAlert(props: {
  readonly now: Date;
  /** #59: only what this chat raised (a chat's repo line); every chat's when left out. */
  readonly threadId?: string;
  /** The calm chat bar: classes that swap the words for the bare count when the bar is narrow. */
  readonly labelClassName?: string;
  readonly countClassName?: string;
}) {
  const all = useNeeds();
  const {
    needs,
    snoozed,
    reminders = [],
  } = props.threadId ? needsOfChat(all, props.threadId) : all;
  const [open, setOpen] = useState(false);
  const count = needs.length;
  const label =
    count === 0
      ? `Nothing needs you${snoozed > 0 ? ` (${snoozed} snoozed)` : ""}`
      : `${count} need${count === 1 ? "s" : ""} you`;
  return (
    <>
      <button
        type="button"
        aria-label={`Needs you: ${label}`}
        onClick={() => setOpen(true)}
        className={cn(
          "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs font-medium",
          count > 0
            ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15"
            : "border-border bg-background text-muted-foreground hover:text-foreground",
        )}
      >
        <BellIcon className="size-3.5" />
        <span className={props.labelClassName}>{count > 0 ? label : "Needs you"}</span>
        {count > 0 && props.countClassName ? (
          <span className={props.countClassName}>{count}</span>
        ) : null}
        {reminders.length > 0 ? (
          <span className="flex items-center gap-0.5 text-muted-foreground">
            <MonitorIcon className="size-3" /> {reminders.length}
          </span>
        ) : null}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Needs you</DialogTitle>
            <DialogDescription>
              {label}. What {props.threadId ? "this chat" : "agents in every chat"} raised to you.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {count + reminders.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing waiting on you.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {needs.map((need) => (
                  <NeedRow key={need.id} need={need} now={props.now} />
                ))}
                {reminders.length > 0 ? (
                  <li className="mt-2 flex items-center gap-1.5 px-0.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
                    <MonitorIcon className="size-3.5" /> At your computer · {reminders.length}
                  </li>
                ) : null}
                {reminders.map((reminder) => (
                  <ReminderRow key={reminder.key} reminder={reminder} now={props.now} />
                ))}
              </ul>
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
