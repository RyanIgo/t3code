import { useNavigate } from "@tanstack/react-router";
import {
  AlarmClockIcon,
  CircleCheckBigIcon,
  CopyIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  MessagesSquareIcon,
  MonitorIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetClose, SheetPopup } from "~/components/ui/sheet";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import {
  needTag,
  type Need,
  answerNeed,
  needLink,
  needSource,
  snooze,
  snoozeTimes,
  refreshNeeds,
  reminderKey,
} from "../needs/needsData";
import { useSeenOnScreen } from "../needs/seenOnScreen";
import { NeedLinks } from "../needs/NeedLinks";
import { NeedChoices, NeedTypeBadge, NeedWhyRec, NeedRelease } from "../needs/NeedTypeBadge";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { PhoneSignInCard } from "../signIn/PhoneSignIn";
import { CloseItemForm } from "../workItems/ItemStatusPicker";
import { Linked } from "../workItems/LinkedText";
import { TICKET_ENDINGS, timeAgo } from "../workItems/workItems";
import { changeWorkItems } from "../workItems/workItemsStore";
import {
  needWhere,
  rowSnoozeKey,
  shortLinks,
  closeTicket,
  type Hotfix,
  onMachine,
  ticketNext,
  type UrgentRow,
} from "./phoneNowData";
import {
  failToast,
  ReplyBox,
  useAtComputer,
  useChatOf,
  useMachineOf,
  useOpenChat,
  WhereTag,
} from "./phoneParts";
import { type RowType, needType, urgentRowType } from "../rowTypes/rowTypes";
import { TypeChip } from "../rowTypes/TypeChip";
import { PanelTitle, useInlinePanel } from "./panelTitle";
import { RemindAtComputer } from "./RemindAtComputer";
import { Tip } from "../TipButton";
import { canSnooze, ME_LIST_FLAG } from "../meList/meList.logic";
import { StepList } from "../meList/StepList";
import { useReleaseFlag } from "../releaseFlags";
import { useRepoLinks } from "../useRepoLinks";

/**
 * Fleet fork (#2): any Urgent row on the phone's Now opens this sheet: what it is, Snooze (1 h,
 * 3 h, tomorrow 7 am), Dismiss where it means something, and Open. A raised need adds its choices
 * and a typed or spoken reply.
 */
export function NeedSheet(props: {
  readonly row: UrgentRow | null;
  readonly now: Date;
  readonly onClose: () => void;
  /** The desktop home (#11) opens it as a side panel; the phone, from the bottom. */
  readonly side?: "bottom" | "right";
  /** Drawn instead of the row's body (the desktop home's answer run for a chat's questions). */
  readonly body?: ReactNode;
}) {
  // Focus the sheet itself, not the reply box: on a phone that would pop the keyboard over it.
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={props.row !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup
        side={props.side ?? "bottom"}
        showCloseButton={false}
        className={props.side === "right" ? "w-[30rem] max-w-[calc(100vw-3rem)]" : "max-h-[88dvh]"}
        variant={props.side === "right" ? "default" : "phone"}
        initialFocus={body}
      >
        {props.body ?? <NeedSheetContent ref={body} {...props} />}
      </SheetPopup>
    </Sheet>
  );
}

/**
 * The sheet's contents without the sheet: the desktop home (#11 pass 3) draws them in its
 * right-hand area, inside an InlinePanelProvider.
 */
export function NeedSheetContent({
  ref = null,
  ...props
}: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly row: UrgentRow | null;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  if (props.row?.kind === "need")
    return (
      <NeedSheetBody
        ref={ref}
        row={props.row}
        need={props.row.need}
        now={props.now}
        onClose={props.onClose}
      />
    );
  if (props.row?.kind === "hotfix")
    return <TicketSheetBody ref={ref} row={props.row} now={props.now} onClose={props.onClose} />;
  return props.row ? (
    <RowSheetBody ref={ref} row={props.row} now={props.now} onClose={props.onClose} />
  ) : null;
}

/** Snooze a row by its own record (a Work Item block, a ticket) or by its row key. */
function snoozeFor(row: UrgentRow, until: Date, ownRecord = false): Promise<unknown> {
  if (row.kind === "need" && (ownRecord || row.need.item || row.need.chatAsk !== undefined))
    return snooze({ need: row.need }, until);
  if (row.kind === "hotfix") return snooze({ ticket: row.ticket }, until);
  const key = rowSnoozeKey(row)!;
  const [title, detail] =
    row.kind === "chat"
      ? [row.title, row.reason === "approval" ? "Approval" : "Question"]
      : row.kind === "asks"
        ? [
            row.chat.chat ?? row.chat.app ?? "A chat",
            `${row.chat.asks.length} question${row.chat.asks.length === 1 ? "" : "s"}`,
          ]
        : [row.need.chat ?? row.need.app ?? "A deploy", shortLinks(row.need.text)];
  return snooze({ row: { key, rowAt: row.at, title, detail } }, until);
}

export function SheetFrame({
  ref,
  handle,
  children,
}: {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /** The grab handle on top; a bottom sheet's, so off inline and in a right-hand panel. */
  readonly handle?: boolean;
  readonly children: ReactNode;
}) {
  const inline = useInlinePanel();
  const showHandle = handle ?? !inline;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="flex min-h-0 flex-col overflow-y-auto pb-safe scrollbar-gutter-both outline-none"
    >
      <div className={cn("flex flex-col gap-3 p-4", showHandle && "pt-1")}>
        {showHandle ? (
          // #43: a bottom sheet's top: the grab handle, and an X to close it.
          <div className="relative flex h-11 shrink-0 items-center justify-center">
            <div className="h-1.5 w-12 rounded-full bg-muted-foreground/40" />
            <Tip tip="Close">
              <SheetClose
                aria-label="Close"
                className="absolute -end-2 top-0"
                render={<Button size="icon-lg" variant="ghost" />}
              >
                <XIcon />
              </SheetClose>
            </Tip>
          </div>
        ) : null}
        {/* Answers count as Rigo's only once this device is signed in. */}
        <PhoneSignInCard />
        {children}
      </div>
    </div>
  );
}

function SheetHead(props: {
  readonly type: RowType;
  readonly label: string;
  readonly context: string | null;
  readonly where: "phone" | "computer";
}) {
  // At a computer everything can be done: no Phone / Needs a computer tag.
  const atComputer = useAtComputer();
  return (
    <div className="flex items-center gap-1.5 text-xs">
      <TypeChip type={props.type} label={props.label} />
      <span className="min-w-0 truncate text-muted-foreground">{props.context}</span>
      {atComputer ? null : (
        <span className="ms-auto">
          <WhereTag where={props.where} />
        </span>
      )}
    </div>
  );
}

export function SnoozeButtons(props: {
  readonly now: Date;
  readonly busy: boolean;
  readonly onSnooze: (until: Date) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <AlarmClockIcon className="size-3.5" /> Snooze
      </span>
      <div className="flex gap-1.5">
        {snoozeTimes(props.now).map((time) => (
          <Button
            key={time.label}
            variant="outline"
            size="lg"
            className="h-11 flex-auto"
            disabled={props.busy}
            onClick={() => props.onSnooze(time.until)}
          >
            {time.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** A chat waiting on an approval or a question, or a chat's questions. */
function RowSheetBody({
  ref,
  ...props
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly row: Exclude<UrgentRow, { kind: "need" | "hotfix" }>;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  const { row } = props;
  const [busy, setBusy] = useState(false);
  const openChat = useOpenChat();
  const machineOf = useMachineOf();
  const navigate = useNavigate();
  const snooze = (until: Date) => {
    setBusy(true);
    void snoozeFor(row, until)
      .then(() => refreshNeeds())
      .then(props.onClose)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const view =
    row.kind === "chat"
      ? {
          label: row.reason === "approval" ? "Approval" : "Question",
          context: [row.app, onMachine(machineOf(row.environmentId))].filter(Boolean).join(" · "),
          title: row.title,
          text:
            row.reason === "approval"
              ? "The chat is waiting for your approval."
              : "The chat asked you something.",
          open: "Open the chat",
          onOpen: () => openChat(row.threadId, row.environmentId),
        }
      : {
          label: `${row.chat.asks.length} question${row.chat.asks.length === 1 ? "" : "s"}`,
          context: [
            row.chat.app,
            onMachine(
              machineOf(
                row.chat.asks[0]?.environmentId,
                row.chat.asks[0]?.machine,
                row.chat.threadId,
              ),
            ),
          ]
            .filter(Boolean)
            .join(" · "),
          title: row.chat.chat ?? row.chat.app ?? "A chat",
          text: row.chat.asks.map((ask) => `• ${ask.text}`).join("\n"),
          open: "Answer them",
          onOpen: () => void navigate({ to: "/hub/$page", params: { page: "answer" }, search: {} }),
        };
  return (
    <SheetFrame ref={ref}>
      <SheetHead
        type={urgentRowType(row)}
        label={view.label}
        context={view.context}
        where="phone"
      />
      <PanelTitle>{view.title}</PanelTitle>
      <p className="text-sm whitespace-pre-wrap">{view.text}</p>
      <p className="text-xs text-muted-foreground">{timeAgo(row.at, props.now)}</p>
      <SnoozeButtons now={props.now} busy={busy} onSnooze={snooze} />
      <Button
        size="lg"
        className="h-11"
        onClick={() => {
          props.onClose();
          view.onOpen();
        }}
      >
        {view.open}
      </Button>
    </SheetFrame>
  );
}

/**
 * A ticket (#13): the ticket itself first. On top the one thing it waits on Rigo for; then the
 * agent's three summaries (issue, resolution, Procore), each with Copy; who asked and what they
 * said, what the agent did, its branch and PR, and its agent chat with the machine it runs on.
 * Snooze and Close sit below the details. Nobody drafts a reply on a ticket.
 */
function TicketSheetBody({
  ref,
  ...props
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly row: Extract<UrgentRow, { kind: "hotfix" }>;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  const { ticket } = props.row;
  const [busy, setBusy] = useState(false);
  const links = useRepoLinks();
  const machineOf = useMachineOf();
  const after = (change: Promise<unknown>) => {
    setBusy(true);
    void change
      .then(() => refreshNeeds())
      .then(props.onClose)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const openTicket = () => links.open(ticket.app, ticket.id);
  return (
    <SheetFrame ref={ref}>
      <SheetHead
        type={urgentRowType(props.row)}
        label="Hot fix"
        context={[
          ticket.app,
          ticket.who,
          ticket.agent
            ? onMachine(
                machineOf(ticket.agent.environmentId, ticket.agent.machine, ticket.agent.threadId),
              )
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        where="phone"
      />
      <PanelTitle>{ticket.title}</PanelTitle>
      <TicketDetails ticket={ticket} now={props.now} />
      <p className="text-xs text-muted-foreground">Updated {timeAgo(ticket.at, props.now)}</p>
      <SnoozeButtons
        now={props.now}
        busy={busy}
        onSnooze={(until) => after(snooze({ ticket }, until))}
      />
      <TicketClose busy={busy} onClose={(outcome) => after(closeTicket(ticket, outcome))} />
      <Button
        size="lg"
        variant="outline"
        className="h-11"
        onClick={() => {
          props.onClose();
          openTicket();
        }}
      >
        Open the ticket on its repo page
      </Button>
    </SheetFrame>
  );
}

/**
 * What a ticket needs from Rigo and what happened on it (#13), shared by the phone sheet, the
 * desktop ticket view and the repo pages: next action, the three summaries with Copy, what they
 * said, what the agent did, then its branch, PR and agent chat with the machine it runs on.
 */
export function TicketDetails(props: {
  readonly ticket: Hotfix;
  readonly now: Date;
  /** The ticket screen's full record: it says the next action itself, and leaves out empty summaries. */
  readonly record?: boolean;
}) {
  const { ticket, record = false } = props;
  const view = ticketNext(ticket);
  const summaries = record ? view.summaries.filter((part) => part.text) : view.summaries;
  return (
    <>
      {record ? null : (
        <div
          className={
            view.onYou
              ? "flex flex-col gap-2 rounded-lg border border-warning/50 bg-warning/8 p-3"
              : "flex flex-col gap-2 rounded-lg border bg-muted/40 p-3"
          }
        >
          <span className="text-xs font-medium text-muted-foreground">Your next action</span>
          <p className="text-sm font-semibold">{view.next}</p>
        </div>
      )}
      {summaries.length > 0 ? (
        <TicketSection title="Summaries">
          {summaries.map((part) => (
            <SummaryPart key={part.key} label={part.label} text={part.text} />
          ))}
        </TicketSection>
      ) : null}
      <TicketSection title={ticket.who ? `What ${ticket.who} said` : "What they said"}>
        {view.said.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing written down yet.</p>
        ) : (
          view.said.map((message) => (
            <p key={message.at} className="text-sm whitespace-pre-wrap">
              <Linked text={message.text} />
            </p>
          ))
        )}
        {view.sent.map((message) => (
          <p key={message.at} className="text-xs text-muted-foreground">
            You sent: {message.text}
          </p>
        ))}
      </TicketSection>
      <TicketSection title="What the agent did">
        {(ticket.steps ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No steps logged yet.</p>
        ) : (
          <ol className="flex flex-col gap-1">
            {(ticket.steps ?? []).map((step) => (
              <li key={`${step.at}:${step.text}`} className="flex gap-2 text-sm">
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {timeAgo(step.at, props.now)}
                </span>
                <span>
                  <Linked text={step.text} />
                </span>
              </li>
            ))}
          </ol>
        )}
      </TicketSection>
      <TicketLinks ticket={ticket} />
    </>
  );
}

function TicketSection(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{props.title}</h3>
      {props.children}
    </section>
  );
}

/** One of the ticket's summaries with Copy; an empty one says it isn't written yet. */
function SummaryPart(props: { readonly label: string; readonly text: string | null }) {
  const { label, text } = props;
  return (
    <div className="flex flex-col gap-1 rounded-md border bg-background p-2.5">
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {label}
        {text ? (
          <Button
            size="xs"
            variant="outline"
            className="ms-auto"
            aria-label={`Copy ${label}`}
            onClick={() =>
              void navigator.clipboard.writeText(text).then(
                () => toastManager.add({ type: "success", title: `${label} copied` }),
                () => toastManager.add({ type: "error", title: `Couldn't copy the ${label}` }),
              )
            }
          >
            <CopyIcon /> Copy
          </Button>
        ) : null}
      </span>
      {text ? (
        <p className="text-sm whitespace-pre-wrap">{text}</p>
      ) : (
        <p className="text-sm text-muted-foreground italic">Not written yet.</p>
      )}
    </div>
  );
}

/** Branch, PR or link, and the ticket's agent chat with the machine it runs on (always named). */
function TicketLinks(props: { readonly ticket: Hotfix }) {
  const { ticket } = props;
  const openChat = useOpenChat();
  const machineOf = useMachineOf();
  const chatOf = useChatOf();
  const agent = ticket.agent ?? null;
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      {ticket.branch ? (
        <span className="flex items-center gap-1.5">
          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <code className="truncate text-xs">{ticket.branch}</code>
        </span>
      ) : null}
      {ticket.link ? (
        <span className="flex items-center gap-1.5">
          <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <Linked text={ticket.link} />
        </span>
      ) : null}
      {agent ? (
        <button
          type="button"
          onClick={() => openChat(agent.threadId, agent.environmentId)}
          className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-2 text-left hover:bg-muted/60"
        >
          <MessagesSquareIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">
              Chat · {agent.chat ?? chatOf(agent.threadId)?.title ?? "its agent"}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {onMachine(machineOf(agent.environmentId, agent.machine, agent.threadId))}
            </span>
          </span>
        </button>
      ) : (
        <p className="text-xs text-muted-foreground">No agent chat on it yet.</p>
      )}
    </div>
  );
}

function NeedSheetBody({
  ref,
  ...props
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly row: UrgentRow;
  readonly need: Need;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  const { need } = props;
  const where = needWhere(need);
  // On the desktop Rigo is at a computer: every action is live.
  const atComputer = useAtComputer();
  const computer = !atComputer && where === "computer";
  const [busy, setBusy] = useState(false);
  const openChat = useOpenChat();
  const machineOf = useMachineOf();
  const act = (work: Promise<unknown>) => {
    setBusy(true);
    void work
      .then(() => refreshNeeds())
      .then(props.onClose)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const [closing, setClosing] = useState(false);
  // Every entry is put off by its own record, so the list's number follows; what can't be isn't offered.
  const meList = useReleaseFlag(ME_LIST_FLAG);
  // #84, #87: the deployed notice is an FYI that clears once Rigo has actually seen it: the
  // page visible and the sheet on screen a few seconds.
  const seenRef = useRef<HTMLSpanElement>(null);
  useSeenOnScreen(seenRef, need.deployed !== undefined, need.deployed, () => {
    if (need.deployed === undefined) return;
    void changeWorkItems(need.threadId, { op: "deploy-ack", deploy: need.deployed }).catch(
      () => undefined,
    );
  });
  const answer = (text: string) => act(answerNeed(need, text));
  const dismiss = () =>
    act(answerNeed(need, need.chatAsk !== undefined ? "got it" : "Dismissed from the phone"));
  return (
    <SheetFrame ref={ref}>
      <span ref={seenRef} aria-hidden="true" className="block h-px" />
      <SheetHead
        type={needType(need)}
        label={needTag(need)}
        context={
          [
            ...needSource(need),
            need.item
              ? need.item.number === 0
                ? need.item.title
                : `Work Item #${need.item.number}`
              : null,
            onMachine(machineOf(need.environmentId, need.machine, need.threadId)),
          ]
            .filter(Boolean)
            .join(" · ") || null
        }
        where={where}
      />
      <PanelTitle>{need.item?.title ?? need.chat ?? "Needs you"}</PanelTitle>
      {need.type ? <NeedTypeBadge type={need.type} className="self-start" /> : null}
      <p className="text-sm whitespace-pre-wrap">{need.text}</p>
      <NeedRelease release={need.release} />
      <NeedWhyRec why={need.why} rec={need.rec} />
      <NeedChoices choices={need.choices} changes={need.changes} alsoFrom={need.alsoFrom} />
      <NeedLinks links={need.links} />
      {meList && need.steps && need.steps.length > 0 ? (
        <StepList entry={need.id} steps={need.steps} />
      ) : null}
      <p className="text-xs text-muted-foreground">{timeAgo(need.at, props.now)}</p>
      {computer ? (
        <div className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 p-3 text-sm">
          <MonitorIcon className="mt-0.5 size-4 shrink-0" />
          <span>Get to a computer for this one. Snooze it until then, or dismiss it.</span>
        </div>
      ) : null}
      {computer ? (
        <RemindAtComputer
          reminder={{
            key: reminderKey.need(need.id),
            kind: "need",
            threadId: need.threadId,
            itemId: need.item?.id ?? null,
            testId: null,
            number: need.item?.number ?? null,
            title: need.item?.title ?? need.chat ?? "Needs you",
            text: need.text,
            app: need.app,
            chat: need.chat,
            environmentId: need.environmentId,
          }}
        />
      ) : null}
      {need.options.length > 0 ? (
        <div className="flex flex-col gap-2">
          {need.options.map((option) => (
            <Button
              key={option}
              size="lg"
              className="h-12 justify-start"
              variant={computer ? "outline" : "default"}
              disabled={busy || computer}
              onClick={() => answer(option)}
            >
              {option}
            </Button>
          ))}
        </div>
      ) : null}
      {(need.item || need.chatAsk !== undefined) && need.stalled !== true ? (
        <ReplyBox busy={busy} onSend={answer} placeholder="Or reply in your own words…" />
      ) : null}
      {!meList || canSnooze(need) ? (
        <SnoozeButtons
          now={props.now}
          busy={busy}
          onSnooze={(until) => {
            setBusy(true);
            void snoozeFor(props.row, until, meList)
              .then(() => refreshNeeds())
              .then(props.onClose)
              .catch(failToast)
              .finally(() => setBusy(false));
          }}
        />
      ) : null}
      {!atComputer && !computer && need.item && need.kind === "question" ? (
        <Button
          variant="ghost"
          className="h-11"
          disabled={busy}
          onClick={() =>
            act(changeWorkItems(need.threadId, { op: "not-phone", item: need.item?.id }))
          }
        >
          <MonitorIcon /> Not doable from my phone
        </Button>
      ) : null}
      {/* #90: the pinned Agent asks entry (item 0) isn't an item to close. */}
      {need.item && need.item.number !== 0 ? (
        closing ? (
          <div className="rounded-lg border p-3">
            <CloseItemForm
              target={{ threadId: need.threadId, item: need.item }}
              touch
              onDone={() => {
                void refreshNeeds().catch(failToast);
                props.onClose();
              }}
            />
          </div>
        ) : (
          <Button
            variant="outline"
            size="lg"
            className="h-11"
            disabled={busy}
            onClick={() => setClosing(true)}
          >
            <CircleCheckBigIcon /> Close item #{need.item.number}: Done or Won't do
          </Button>
        )
      ) : null}
      {need.item ? (
        <OpenNeedLink
          link={needLink(need)}
          onOpen={props.onClose}
          size="lg"
          variant="secondary"
          className="h-11"
        />
      ) : null}
      <div className="grid grid-cols-2 gap-1.5">
        {need.batch === undefined && !(meList && need.chatWaiting !== undefined) ? (
          <Button variant="outline" size="lg" className="h-11" disabled={busy} onClick={dismiss}>
            <XIcon /> Dismiss
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="lg"
          className="h-11"
          onClick={() => {
            props.onClose();
            openChat(need.threadId, need.environmentId);
          }}
        >
          Open the chat
        </Button>
      </div>
    </SheetFrame>
  );
}

/** Close a ticket (#7 round 2): one tap on how it ended, or say it in your own words. */
export function TicketClose(props: {
  readonly busy: boolean;
  readonly onClose: (outcome: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <CircleCheckBigIcon className="size-3.5" /> Close it: how did it end?
      </span>
      <div className="grid grid-cols-2 gap-1.5">
        {TICKET_ENDINGS.map((ending) => (
          <Button
            key={ending}
            variant="outline"
            size="lg"
            className="h-11"
            disabled={props.busy}
            onClick={() => props.onClose(ending)}
          >
            {ending}
          </Button>
        ))}
      </div>
      <ReplyBox
        busy={props.busy}
        sendLabel="Close the ticket"
        onSend={props.onClose}
        placeholder="Or say how it ended…"
      />
    </div>
  );
}
