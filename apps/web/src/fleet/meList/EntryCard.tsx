import {
  AlarmClockIcon,
  ChevronDownIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  ListChecksIcon,
  Maximize2Icon,
  MessageSquareIcon,
  SkipForwardIcon,
  TicketIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { useDeployConfirm } from "../needs/DeployConfirm";
import { useTablet } from "../touch/ipad";
import { EntryFeedback, EntryHistoryList, RewritingTag } from "../needs/EntryFeedback";
import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import { NeedLinks } from "../needs/NeedLinks";
import {
  answerNeed,
  type Need,
  NEED_TYPE_LABEL,
  needTag,
  refreshNeeds,
  settleNeed,
  snooze,
  type SnoozeTarget,
} from "../needs/needsData";
import { NeedChoices, NeedRelease } from "../needs/NeedTypeBadge";
import { WORD_TONE } from "../needs/OneList";
import { NEED_WORD, type NeedWord } from "../needs/oneList.logic";
import { backAt, optionView, splitAsk } from "../phoneNeeds/phoneNeedsData";
import { choiceOf } from "../phoneNow/answerCard.logic";
import { shortLinks, ticketNext } from "../phoneNow/phoneNowData";
import { failToast, ReplyBox } from "../phoneNow/phoneParts";
import { entryButton } from "../ticketView/askButton.logic";
import { useScreenNow } from "../useScreenNow";
import { ItemClosePopover } from "../workItems/ItemStatusPicker";
import { timeAgo } from "../workItems/workItems";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import { canSnooze, isLong, laterChoices, type MeCard } from "./meList.logic";
import { phoneCardActions } from "./phoneCard.logic";
import { CardMoreButton, TypeAnswerButton } from "./PhoneCardParts";
import { StepList } from "./StepList";
import { useReleaseFlag } from "../releaseFlags";
import { TipButton } from "../TipButton";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";
import { reviewLine } from "./yourTurn.logic";

/** Where a card's links go; null where the card is already there (a chat's own Agent asks). */
export interface CardOpeners {
  readonly chat: ((card: MeCard) => void) | null;
  readonly item: ((card: MeCard) => void) | null;
  readonly ticket: (app: string, ticket: string) => void;
  /** The computer's main area, for a question too long for the column. */
  readonly large: ((card: MeCard) => void) | null;
}

const EDGE: Record<NeedWord, string> = {
  fix: "border-l-destructive",
  approve: "border-l-warning",
  answer: "border-l-guest",
  test: "border-l-info",
};

/** The hub keeps a skipped question open on his list; it is not a decision. */
const SKIP_ANSWER = "Skip / decide later";
const isSkip = (option: string) => /^\s*(skip\b|decide later\b)/i.test(option);

/** Its own component so the minute's tick redraws the age, not the card. */
function Ago(props: { readonly at: string }) {
  const now = useScreenNow();
  return <span className="text-2xs text-muted-foreground">{timeAgo(props.at, now)}</span>;
}

function History(props: { readonly history: NonNullable<Need["history"]> }) {
  return <EntryHistoryList history={props.history} now={useScreenNow()} />;
}

/** What a card asks, why, and what the agent recommends. */
function askOf(card: MeCard) {
  const { source } = card;
  switch (source.kind) {
    case "need":
      return splitAsk(shortLinks(source.need.text), { why: source.need.why, rec: source.need.rec });
    case "hotfix":
      return {
        what: source.ticket.title,
        why: shortLinks(ticketNext(source.ticket).next),
        rec: null,
      };
    case "chat":
      return {
        what:
          source.chat.reason === "approval"
            ? "Waiting in the chat for your approval"
            : "Waiting in the chat for your answer",
        why: null,
        rec: null,
      };
    case "test":
      return {
        what: `${source.row.toTest} to test on this item`,
        why: null,
        rec: null,
      };
  }
}

/** What Later snoozes; null where nothing can be put off. */
function laterFor(card: MeCard): SnoozeTarget | null {
  const { source } = card;
  if (source.kind === "hotfix") return { ticket: { app: source.ticket.app, id: source.ticket.id } };
  return source.kind === "need" && canSnooze(source.need) ? { need: source.need } : null;
}

/** What he can answer with here, from what the entry is. */
function answersOf(need: Need | null) {
  if (need === null || need.chatWaiting !== undefined)
    return { words: false, gotIt: false, skip: false };
  const words =
    need.batch === undefined &&
    need.deploy === undefined &&
    need.stalled !== true &&
    need.finding === undefined &&
    need.machineKey === undefined &&
    (need.item !== null || need.chatAsk !== undefined || need.question !== undefined);
  const gotIt =
    need.options.length === 0 &&
    need.loginExpiry === undefined &&
    need.machineKey === undefined &&
    (!words || need.kind === "issue");
  // Only a question card stays open after a skip; anything else would read it as his answer.
  const skip = need.question !== undefined && !need.options.some(isSkip);
  return { words, gotIt, skip };
}

/** A card's icon link at a computer: small, quiet, and a thumb's size on an iPad. */
const ICON = {
  size: "icon-xs",
  variant: "ghost",
  side: "top",
  className: "ipad:size-11",
} as const;

const LINK =
  "cursor-pointer underline underline-offset-2 hover:text-foreground ipad:inline-flex ipad:min-h-11 ipad:items-center ipad:rounded-md ipad:border ipad:bg-card ipad:px-3 ipad:text-sm ipad:text-foreground ipad:no-underline";

/**
 * Fleet fork: one thing waiting on Rigo, the same card on the phone, in the computer's Me list and
 * in a chat's Agent asks: what to do, why, its steps, the choices to press or an answer in words,
 * then Later, Skip, Open chat and More. `computer` sizes it for a pointer and opens small menus
 * where the phone has sheets.
 */
export function EntryCard(props: {
  readonly card: MeCard;
  readonly computer: boolean;
  /** Open in the main area, or where J / K is. */
  readonly active?: boolean;
  readonly openers: CardOpeners;
  /** On Your turn: what kind of wait it is and what his answer unblocks. */
  readonly turn?: { readonly label: string; readonly unblocks: string } | undefined;
}) {
  const { card, computer, openers, turn } = props;
  // On the phone, the choices first and the rest behind ⋯, with the chat link kept.
  const phone = usePhoneFixes() && !computer;
  // An iPad does what a computer does, even at a phone's width (Split View).
  const tablet = useTablet();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [more, setMore] = useState(false);
  const [feedback, setFeedback] = useState(false);
  // The card's links as icons with hover text, and "Answered elsewhere?" asked plainly.
  const icons = useReleaseFlag(ONE_COUNT_FLAG);
  const cardRef = useRef<HTMLElement>(null);
  const active = props.active === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list (the DOM's) to the card J / K moved to
  useEffect(() => {
    if (active) cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = (change: Promise<unknown>, done: () => void) => {
    setBusy(true);
    void change
      .then(() => {
        done();
        return refreshNeeds();
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };

  const { source } = card;
  const need = source.kind === "need" ? source.need : null;
  // his review lives on the item; here it is one line that opens it.
  const firstReview = source.kind === "test" ? source.cards[0] : undefined;
  const ask =
    source.kind === "test"
      ? {
          ...askOf(card),
          what:
            turn && firstReview ? reviewLine(firstReview) : "Your review is waiting on the item",
        }
      : askOf(card);
  const inChat = source.kind === "chat" || need?.chatWaiting !== undefined;
  // On the phone, a question raised as one for a computer is too big for a card: it opens the chat.
  const needsChat =
    !computer &&
    !tablet &&
    need?.where === "computer" &&
    (need.kind === "question" || need.kind === "approval");
  const can = answersOf(needsChat ? null : need);
  // The page a "mark the page" ask is about leads the card, never left under More.
  const lead = need && !inChat ? entryButton(need) : null;
  const options =
    need && !needsChat && !inChat
      ? need.options.map((option) => {
          const view = optionView(option, ask.rec ?? undefined);
          const said = choiceOf(option, need.choices);
          return {
            option,
            recommended: view.recommended,
            label: computer && said.does ? optionView(said.label, undefined).label : view.label,
            does: computer && said.does ? optionView(said.does, undefined).label : null,
          };
        })
      : [];
  const answer = (text: string, label = text) =>
    need && run(answerNeed(need, text), () => setSent(label));
  const deploy = useDeployConfirm(need?.release);
  const tag = need
    ? need.chatWaiting !== undefined
      ? null
      : needTag(need)
    : source.kind === "hotfix"
      ? "Hot fix"
      : null;
  const later = laterFor(card);
  const settleKey = need?.settleKey;
  const settle = () => {
    if (need && settleKey !== undefined)
      run(settleNeed(need.threadId, settleKey), () => setSent("Already answered"));
  };
  const giveFeedback = need?.entryId !== undefined;
  const openChat = card.threadId !== null ? openers.chat : null;
  const openItem = card.item && card.item.number > 0 && card.threadId ? openers.item : null;
  const skip = () => need && run(answerNeed(need, SKIP_ANSWER), () => setSkipped(true));
  const phoneActions = phone
    ? phoneCardActions({
        item: openItem !== null,
        ticket: source.kind === "hotfix",
        skip: can.skip && sent === null,
        later: later !== null && sent === null,
        settled: settleKey !== undefined && sent === null,
        details: need !== null && !inChat,
      })
    : [];

  return (
    <article
      ref={cardRef}
      aria-label={`${NEED_WORD[card.word]}: ${ask.what}`}
      aria-current={active ? "true" : undefined}
      data-me-card={card.key}
      className={cn(
        // Clear of the list's pinned chat and work item lines.
        "scroll-mt-18 scroll-mb-3 [&_:is(a,button,textarea)]:scroll-mt-18",
        "flex min-w-0 flex-col gap-1.5 rounded-xl border border-l-4 bg-card px-3 py-2.5",
        EDGE[card.word],
        active && "ring-2 ring-primary",
      )}
    >
      <span className="flex flex-wrap items-center gap-1">
        <span
          className={cn(
            "rounded-full px-1.5 text-2xs leading-4 font-semibold",
            WORD_TONE[card.word],
          )}
        >
          {turn ? turn.label : NEED_WORD[card.word]}
        </span>
        {card.ticket ? (
          <span className="rounded-full bg-muted px-1.5 text-2xs leading-4 font-semibold text-muted-foreground">
            Ticket
          </span>
        ) : null}
        {tag && tag !== "Question" && tag !== "Approval" ? (
          <span className="text-2xs text-muted-foreground">{tag}</span>
        ) : null}
        {need?.rewriting ? <RewritingTag /> : null}
        {card.at ? (
          <span className="ms-auto">
            <Ago at={card.at} />
          </span>
        ) : null}
      </span>
      {need?.maybeSettled === true && sent === null ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <MaybeSettledTag />
          {settleKey !== undefined && !phone ? (
            <Button
              size={computer ? "xs" : "sm"}
              className="ipad:h-11"
              variant="outline"
              disabled={busy}
              onClick={settle}
            >
              {icons ? "Yes, clear it" : "Already answered"}
            </Button>
          ) : null}
        </span>
      ) : null}
      <p className="text-sm leading-snug font-semibold wrap-anywhere whitespace-pre-wrap">
        {needsChat ? (
          <span className="me-1 inline-flex items-center gap-1 text-guest-foreground">
            <MessageSquareIcon className="size-3.5" aria-hidden /> Needs the chat:
          </span>
        ) : null}
        {ask.what}
      </p>
      {turn ? (
        <p className="text-xs leading-snug wrap-anywhere text-muted-foreground">
          <span className="font-medium text-foreground">Unblocks:</span> {turn.unblocks}
        </p>
      ) : null}
      {lead && sent === null ? (
        <Button
          size={computer ? "sm" : "lg"}
          className={computer ? "self-start ipad:h-11" : "h-11 self-start"}
          render={<a href={lead.url} target="_blank" rel="noreferrer" />}
        >
          {lead.label} <ExternalLinkIcon aria-hidden />
        </Button>
      ) : null}
      <NeedRelease release={need?.release} />
      {need?.rewriting ? (
        <p className="text-xs leading-snug text-muted-foreground">
          Sent back to rewrite "{need.rewriting.option}": {need.rewriting.why}
        </p>
      ) : null}
      {ask.why ? <Labelled label="Why">{ask.why}</Labelled> : null}
      {ask.rec && !options.some((option) => option.recommended) ? (
        <Labelled label="Recommended">{ask.rec}</Labelled>
      ) : null}
      {need?.steps && need.steps.length > 0 ? (
        <StepList entry={need.id} steps={need.steps} />
      ) : null}

      {sent !== null ? (
        <p className="text-xs font-medium text-success">Sent: {sent}</p>
      ) : feedback && need ? (
        <EntryFeedback
          entry={need}
          onBack={() => setFeedback(false)}
          onSent={() => {
            setFeedback(false);
            void refreshNeeds();
          }}
          onDecide={(choice) => answerNeed(need, choice)}
        />
      ) : source.kind === "test" ? (
        openItem ? (
          <Button
            size={computer ? "sm" : "lg"}
            variant="outline"
            className={computer ? "self-start ipad:h-11" : "h-11"}
            onClick={() => openItem(card)}
          >
            Open your review
          </Button>
        ) : null
      ) : (
        <>
          {skipped ? (
            <p className="text-xs text-muted-foreground">
              Skipped for now: it stays here until you answer.
            </p>
          ) : null}
          {needsChat || inChat ? (
            openChat ? (
              <Button
                size={computer ? "sm" : "lg"}
                className={computer ? undefined : "h-11"}
                onClick={() => openChat(card)}
              >
                Open the chat to answer
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Answer it in the chat itself.</p>
            )
          ) : null}
          {deploy.dialog}
          {options.length > 0 ? (
            <div className="flex flex-col gap-1.5" role="group" aria-label="Choices">
              {options.map((entry, index) => (
                <button
                  key={entry.option}
                  type="button"
                  disabled={busy}
                  onClick={() => deploy.ask(() => answer(entry.option, entry.label))}
                  className={cn(
                    "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-left text-sm hover:bg-muted/60 active:bg-muted disabled:opacity-60",
                    computer ? "min-h-8 py-1.5 ipad:min-h-11" : "min-h-11 py-2",
                    entry.recommended && "border-success/60 bg-success/6",
                  )}
                >
                  <span
                    aria-hidden
                    className="inline-flex size-5 shrink-0 items-center justify-center rounded border text-xs text-muted-foreground ipad:hidden"
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {entry.label}
                    {entry.does ? (
                      <span className="block text-xs leading-snug text-muted-foreground">
                        {entry.does}
                      </span>
                    ) : null}
                  </span>
                  {entry.recommended ? (
                    <span className="shrink-0 text-2xs font-bold text-success">★ Recommended</span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
          {can.words && phone ? (
            <TypeAnswerButton
              busy={busy}
              afterChoices={options.length > 0}
              onSend={(text) => answer(text)}
            />
          ) : can.words ? (
            <ReplyBox
              busy={busy}
              compact={computer}
              placeholder={options.length > 0 ? "Or type an answer" : "Type an answer"}
              onSend={(text) => answer(text)}
            />
          ) : null}
          {can.gotIt ? (
            <Button
              size={phone ? "sm-touch" : "sm"}
              variant="outline"
              disabled={busy}
              onClick={() => answer("got it", "Got it")}
            >
              Got it
            </Button>
          ) : null}
        </>
      )}

      {phone ? (
        <span className="flex items-center gap-2 pt-0.5">
          {openChat && !inChat ? (
            <Button
              variant="outline"
              size="sm-touch"
              className="touch-manipulation"
              onClick={() => openChat(card)}
            >
              <MessageSquareIcon aria-hidden /> Open chat
            </Button>
          ) : null}
          <span className="ms-auto" />
          <CardMoreButton
            actions={phoneActions}
            busy={busy}
            onLater={(until) => later && putLater(later, until)}
            onAction={(action) => {
              if (action === "item") openItem?.(card);
              else if (action === "ticket" && source.kind === "hotfix")
                openers.ticket(source.ticket.app, source.ticket.id);
              else if (action === "skip") skip();
              else if (action === "settled") settle();
              else if (action === "details") setMore(!more);
            }}
          />
        </span>
      ) : icons ? (
        <span className="flex flex-wrap items-center gap-1 pt-0.5 text-muted-foreground ipad:gap-2">
          {openChat && !inChat ? (
            <TipButton {...ICON} label="Open the chat" onClick={() => openChat(card)}>
              <MessageSquareIcon />
            </TipButton>
          ) : null}
          {openItem ? (
            <TipButton {...ICON} label="Open the Work Item" onClick={() => openItem(card)}>
              <ListChecksIcon />
            </TipButton>
          ) : null}
          {source.kind === "hotfix" ? (
            <TipButton
              {...ICON}
              label="Open the ticket"
              onClick={() => openers.ticket(source.ticket.app, source.ticket.id)}
            >
              <TicketIcon />
            </TipButton>
          ) : null}
          {openers.large && need && !inChat && isLong(ask.what, ask.why) ? (
            <TipButton {...ICON} label="Read it larger" onClick={() => openers.large?.(card)}>
              <Maximize2Icon />
            </TipButton>
          ) : null}
          {can.skip && sent === null ? (
            <TipButton
              {...ICON}
              label="Skip: decide later, it stays open"
              disabled={busy}
              onClick={skip}
            >
              <SkipForwardIcon />
            </TipButton>
          ) : null}
          {need && !inChat ? (
            <TipButton
              {...ICON}
              label={more ? "Hide the details" : "Details: background, links, feedback"}
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              <EllipsisIcon />
            </TipButton>
          ) : null}
          {later && sent === null ? (
            <LaterButton target={later} computer={computer} busy={busy} />
          ) : null}
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-muted-foreground ipad:gap-2">
          {openChat && !inChat ? (
            <button type="button" className={LINK} onClick={() => openChat(card)}>
              Open chat
            </button>
          ) : null}
          {openItem ? (
            <button type="button" className={LINK} onClick={() => openItem(card)}>
              Open item
            </button>
          ) : null}
          {source.kind === "hotfix" ? (
            <button
              type="button"
              className={LINK}
              onClick={() => openers.ticket(source.ticket.app, source.ticket.id)}
            >
              Open ticket
            </button>
          ) : null}
          {openers.large && need && !inChat && isLong(ask.what, ask.why) ? (
            <button type="button" className={LINK} onClick={() => openers.large?.(card)}>
              Read it larger
            </button>
          ) : null}
          {can.skip && sent === null ? (
            <button type="button" disabled={busy} className={LINK} onClick={skip}>
              Skip
            </button>
          ) : null}
          {need && !inChat ? (
            <button
              type="button"
              aria-expanded={more}
              className={cn(LINK, "inline-flex items-center gap-0.5")}
              onClick={() => setMore(!more)}
            >
              More <ChevronDownIcon aria-hidden className={cn("size-3", more && "rotate-180")} />
            </button>
          ) : null}
          {later && sent === null ? (
            <LaterButton target={later} computer={computer} busy={busy} />
          ) : null}
        </span>
      )}
      {more && need ? (
        <div className="flex flex-col gap-1.5 border-t pt-2 text-xs" data-card-more="">
          {need.background && need.background.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-muted-foreground">
              {need.background.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          <NeedChoices
            // The computer's choices already say what each one does.
            choices={computer ? undefined : need.choices}
            changes={need.changes}
            alsoFrom={need.alsoFrom}
          />
          <NeedLinks links={need.links} />
          {need.type ? (
            <span className="text-muted-foreground">Raised as: {NEED_TYPE_LABEL[need.type]}</span>
          ) : null}
          {need.history ? <History history={need.history} /> : null}
          <span className="flex flex-wrap gap-1.5">
            {giveFeedback && sent === null && !feedback ? (
              <Button
                size="xs"
                className="ipad:h-11"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setFeedback(true);
                  setMore(false);
                }}
              >
                <MessageSquareIcon /> Feedback
              </Button>
            ) : null}
            {settleKey !== undefined && need.maybeSettled !== true && sent === null ? (
              <Button
                size="xs"
                className="ipad:h-11"
                variant="outline"
                disabled={busy}
                onClick={settle}
              >
                {icons ? "Answered elsewhere: clear it" : "Already answered"}
              </Button>
            ) : null}
            {need.chatAsk !== undefined && sent === null ? (
              <Button
                size="xs"
                className="ipad:h-11"
                variant="outline"
                disabled={busy}
                onClick={() => answer("got it", "Dismissed")}
              >
                Dismiss
              </Button>
            ) : null}
            {computer && openItem && need.item ? (
              <ItemClosePopover
                target={{ threadId: need.threadId, item: need.item }}
                onClosed={() => void refreshNeeds()}
              />
            ) : null}
          </span>
        </div>
      ) : null}
    </article>
  );
}

function Labelled(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <p className="text-xs leading-snug wrap-anywhere text-muted-foreground">
      <span className="font-semibold text-foreground">{props.label}:</span> {props.children}
    </p>
  );
}

/** Puts a card off until `until`, says when it comes back, and refreshes the list. */
function putLater(target: SnoozeTarget, until: Date): Promise<unknown> {
  return snooze(target, until)
    .then(() => {
      toastManager.add({
        type: "success",
        title: `Later: ${backAt(until.toISOString(), new Date())}`,
      });
      return refreshNeeds();
    })
    .catch(failToast);
}

/** Later: one press puts it off for an hour; the arrow offers the other times. */
function LaterButton(props: {
  readonly target: SnoozeTarget;
  readonly computer: boolean;
  readonly busy: boolean;
}) {
  // The times are read when they are asked for, so an hour is an hour from the press.
  const [openedAt, setOpenedAt] = useState<Date | null>(null);
  const choosing = openedAt !== null;
  const setChoosing = (open: boolean) => setOpenedAt(open ? new Date() : null);
  const [busy, setBusy] = useState(false);
  const put = (until: Date) => {
    setBusy(true);
    setChoosing(false);
    void putLater(props.target, until).finally(() => setBusy(false));
  };
  const times = openedAt ? laterChoices(openedAt, props.computer).slice(1) : [];
  const height = props.computer ? "min-h-6 ipad:min-h-11" : "min-h-8 ipad:min-h-11";
  const arrow = (
    <button
      type="button"
      aria-label="More Later times"
      className={cn(
        "flex cursor-pointer items-center border-s px-1.5 hover:bg-muted/60 ipad:px-3",
        height,
      )}
    >
      <ChevronDownIcon className={cn("size-3.5", choosing && "rotate-180")} />
    </button>
  );
  return (
    <span className="ms-auto flex flex-wrap items-center justify-end gap-1 text-foreground">
      {props.computer
        ? null
        : times.map((time) => (
            <Button
              key={time.label}
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => put(time.until)}
            >
              {time.label}
            </Button>
          ))}
      <span className="flex items-center rounded-md border">
        <button
          type="button"
          disabled={busy || props.busy}
          onClick={() => put(laterChoices(new Date(), props.computer)[0]!.until)}
          className={cn(
            "flex cursor-pointer items-center gap-1 px-2 hover:bg-muted/60 disabled:opacity-60",
            height,
          )}
        >
          <AlarmClockIcon className="size-3.5" aria-hidden /> Later
        </button>
        {props.computer ? (
          <Menu open={choosing} onOpenChange={setChoosing}>
            <MenuTrigger render={arrow} />
            <MenuPopup align="end" width="content">
              {times.map((time) => (
                <MenuItem key={time.label} disabled={busy} onClick={() => put(time.until)}>
                  {time.label}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        ) : (
          <button
            type="button"
            aria-label="More Later times"
            aria-expanded={choosing}
            onClick={() => setChoosing(!choosing)}
            className={cn("flex cursor-pointer items-center border-s px-1.5", height)}
          >
            <ChevronDownIcon className={cn("size-3.5", choosing && "rotate-180")} />
          </button>
        )}
      </span>
    </span>
  );
}
