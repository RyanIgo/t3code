import { CircleUserIcon, SendIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";

import { type CardOpeners, EntryCard } from "../meList/EntryCard";
import { chatMeCards, countOf } from "../meList/meList.logic";
import { useNeeds } from "../needs/needsData";
import { groupCards } from "../phoneNeeds/phoneNeedsData";
import { useRepoLinks } from "../useRepoLinks";
import { Linked } from "./LinkedText";
import { AgentFindings, auditLine, findingsLine } from "./AgentFindings";
import { useReleaseFlag } from "../releaseFlags";
import { Tip } from "../TipButton";
import { openYourTurn, useTurnCount } from "../yourTurn/YourTurnDrawer";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";
import { type AgentFinding, type ItemComment, openAgentAsks, type WorkItem } from "./workItems";

/** What "Skip / decide later" sends: the hub keeps the question open, it is not a decision (#75). */
const SKIP_ANSWER = "Skip / decide later";
const NO_FINDINGS: ReadonlyArray<AgentFinding> = [];

/**
 * What this chat waits on Rigo for, as the Me list's cards, then the open questions the Me list
 * doesn't have here (put off, or asked by another chat first).
 */
function useChatAsks(asks: WorkItem | null, threadId: string) {
  const list = useNeeds();
  const open = openAgentAsks(asks);
  const cards = chatMeCards(list, threadId);
  const shown = new Set(
    cards.flatMap((card) => (card.source.kind === "need" ? [card.source.need.question] : [])),
  );
  const rest = open.filter((question) => !shown.has(question.id));
  // Me's number leaves out what he put off, so the two agree.
  return { cards, rest, total: countOf(cards) };
}

/** The chat's items with an entry on the Me list, so their status can say so. */
export function useItemsOnMe(threadId: string): ReadonlySet<number> {
  const list = useNeeds();
  return new Set(
    chatMeCards(list, threadId).flatMap((card) => (card.item ? [card.item.number] : [])),
  );
}

/**
 * The pinned Me entry, beside Deploys at the top of a chat's Work Items: everything the chat waits
 * on Rigo for.
 */
export function AgentAsksRow(props: {
  readonly asks: WorkItem | null;
  readonly findings?: ReadonlyArray<AgentFinding> | undefined;
  readonly threadId: string;
  readonly active: boolean;
  readonly onSelect: () => void;
  /** The phone's list: taller, rounder, like its item rows. */
  readonly phone?: boolean;
}) {
  const { total: open } = useChatAsks(props.asks, props.threadId);
  const findings = props.findings ?? NO_FINDINGS;
  const oneCount = useReleaseFlag(ONE_COUNT_FLAG);
  if (oneCount) return <ChatAsksRow {...props} findings={findings} />;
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
      <CircleUserIcon className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Me</span>
        <span className="block truncate text-2xs text-muted-foreground">
          {open > 0 ? `${open} waiting on you` : "Nothing waiting on you"}
        </span>
        {findings.length > 0 ? (
          <span className="block truncate text-2xs text-muted-foreground">
            {findingsLine(findings)}
          </span>
        ) : null}
      </span>
      {open > 0 ? (
        <span className="rounded-full bg-warning/15 px-1.5 text-2xs text-warning">{open}</span>
      ) : null}
    </button>
  );
}

/**
 * The pinned row as Your turn's part for this chat. It says Your turn's number for the chat
 * and opens Your turn on it; the agent's audit findings, when any, still open here.
 */
function ChatAsksRow(props: {
  readonly asks: WorkItem | null;
  readonly findings: ReadonlyArray<AgentFinding>;
  readonly threadId: string;
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly phone?: boolean;
}) {
  const open = useTurnCount({ threadId: props.threadId });
  const { findings } = props;
  return (
    <div
      className={cn(
        "flex w-full items-center gap-2 border bg-background",
        props.phone ? "min-h-11 rounded-xl bg-card px-3 py-2" : "mb-2 rounded-lg px-2.5 py-2",
        open > 0 && "border-l-4 border-l-guest",
        props.active && "border-primary ring-1 ring-primary",
      )}
    >
      <Tip tip="Opens Your turn on this chat">
        <button
          type="button"
          onClick={() => openYourTurn(props.threadId)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <CircleUserIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Asks from this chat</span>
            <span className="block truncate text-2xs text-muted-foreground">
              {open > 0 ? `${open} waiting on you` : "Nothing waiting on you"}
            </span>
          </span>
          {open > 0 ? (
            <span className="rounded-full bg-warning/15 px-1.5 text-2xs text-warning">{open}</span>
          ) : null}
        </button>
      </Tip>
      {findings.length > 0 ? (
        <Tip tip="What the auditor found in this chat's work, for its agent to fix">
          <button
            type="button"
            onClick={props.onSelect}
            aria-current={props.active}
            className="shrink-0 cursor-pointer rounded-full border px-1.5 text-2xs text-muted-foreground hover:bg-muted"
          >
            {auditLine(findings)}
          </button>
        </Tip>
      ) : null}
    </div>
  );
}

/** One open question: its choices, Skip / decide later, or an answer in words. */
function AskCard(props: {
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
 * The chat's Me: what waits on Rigo, by item, with the same answer buttons as anywhere else,
 * helper questions the dev thread still has, and Rigo's decisions there (newest first).
 */
export function AgentAsksView(props: {
  readonly asks: WorkItem | null;
  readonly findings?: ReadonlyArray<AgentFinding> | undefined;
  readonly threadId: string;
  readonly onAnswer: (question: string, answer: string) => Promise<void>;
  readonly onOpenItem: (number: number) => void;
  readonly phone?: boolean;
}) {
  const { cards, rest: open } = useChatAsks(props.asks, props.threadId);
  const findings = props.findings ?? NO_FINDINGS;
  const links = useRepoLinks();
  // The chat is already here, so its cards don't offer to open it.
  const openers: CardOpeners = {
    chat: null,
    item: (card) => card.item && props.onOpenItem(card.item.number),
    ticket: (app, ticket) => links.open(app, ticket),
    large: null,
  };
  const sections = groupCards(cards).flatMap((chat) => chat.items);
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
          <CircleUserIcon className="size-5 text-primary" />
          <h2 className="text-base font-semibold">Me</h2>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Everything this chat waits on you for, the same as on your Me list. Answer here or there:
          it clears in both.
        </p>
      </div>
      <section>
        <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
          Open for you
        </h3>
        {cards.length + open.length === 0 ? (
          <p className="text-muted-foreground">Nothing waiting on you here.</p>
        ) : (
          <div className="flex max-w-2xl flex-col gap-3">
            {sections.map((section) => (
              <div key={section.key} className="flex flex-col gap-1.5">
                <h4 className="truncate text-xs text-muted-foreground">
                  {section.item && section.item.number > 0 ? (
                    <>
                      <span className="font-semibold text-foreground">#{section.item.number}</span>{" "}
                      {section.item.title}
                    </>
                  ) : (
                    "Not about one item"
                  )}
                </h4>
                <ul className="flex flex-col gap-2">
                  {section.cards.map((card) => (
                    <li key={card.key}>
                      <EntryCard card={card} computer={!props.phone} openers={openers} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {open.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <h4 className="text-xs text-muted-foreground">
                  Also open · put off, or on your list from another chat
                </h4>
                <ul className="flex flex-col gap-2">
                  {open.map((question) => (
                    <AskCard
                      key={question.id}
                      question={question}
                      onAnswer={(answer) => props.onAnswer(question.id, answer)}
                    />
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </section>
      <AgentFindings findings={findings} />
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
