import { useNavigate } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  EllipsisIcon,
  GaugeIcon,
  MonitorIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  BellRingIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { readIssueListPreferences } from "~/components/issue/issueListPreferences";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "~/components/pullRequest/pullRequestListPreferences";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "~/state/environments";

import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import { NeedsGroupsLine, useNeedsYouCount } from "../needs/needsCount";
import { clearReminder, needSource, refreshNeeds } from "../needs/needsData";
import { ItemStatusSheet, type StatusTarget, StatusPill } from "../workItems/ItemStatusPicker";
import { timeAgo } from "../workItems/workItems";
import { changeWorkItems } from "../workItems/workItemsStore";
import { NeedSheet, needLabel } from "./NeedSheet";
import { PhoneAlertsCard } from "./PhoneAlerts";
import { PhoneNewTicket } from "./PhoneNewTicket";
import {
  askChatSource,
  HANDOFFS_FLAG,
  needWhere,
  onMachine,
  refreshPhoneNow,
  shortLinks,
  snoozeRow,
  snoozeTicket,
  ticketNext,
  testGroupLines,
  toTestByChat,
  type UrgentRow,
} from "./phoneNowData";
import { needType } from "../rowTypes/rowTypes";
import { TypeBadge, TypeChip } from "../rowTypes/TypeChip";
import { useUrgentRows } from "./urgentRows";
import { useReleaseFlag } from "../releaseFlags";
import {
  failToast,
  PhoneTopBar,
  useChatOf,
  useMachineOf,
  useOpenChat,
  WhereTag,
} from "./phoneParts";
import { useRepoLinks } from "../useRepoLinks";

function Section(props: {
  readonly title: string;
  readonly count: number;
  readonly hint: ReactNode;
  readonly badge?: ReactNode;
  readonly tone: "red" | "muted";
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          {props.title}
          <span
            className={cn(
              "rounded-full px-2 text-xs leading-5",
              props.tone === "red" ? "bg-destructive text-white" : "bg-muted text-muted-foreground",
            )}
          >
            {props.count}
          </span>
          {props.badge ? <span className="ms-auto">{props.badge}</span> : null}
        </h2>
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      </div>
      {props.children}
    </section>
  );
}

function RowCard(props: {
  readonly tone: "red" | "amber" | "purple" | "plain";
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn(
        "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border border-l-4 bg-card py-2.5 ps-3 pe-2 text-left active:bg-muted",
        props.tone === "red" && "border-l-destructive",
        props.tone === "amber" && "border-l-warning",
        props.tone === "purple" && "border-l-guest",
        props.tone === "plain" && "border-l-border",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">{props.children}</span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/**
 * Fleet fork (#2): the phone's own Now. Urgent first (each row says whether the phone can do it),
 * then Ready to test (computer work), then everything else folded. "+ New ticket" sits above the
 * tab bar. The web's Now is unchanged.
 */
export function PhoneNowPage() {
  const { data, urgent, snoozedRows, nowEntries, chats, byKey } = useUrgentRows();
  const navigate = useNavigate();
  const links = useRepoLinks();
  const openChat = useOpenChat();
  const machineOf = useMachineOf();
  const chatOf = useChatOf();
  const [open, setOpen] = useState<UrgentRow | null>(null);
  const [newTicket, setNewTicket] = useState(false);
  const [elseOpen, setElseOpen] = useState(false);
  const [statusOf, setStatusOf] = useState<StatusTarget | null>(null);
  const held = data.held ?? [];
  const now = new Date(useNowMinute());
  // #95: the one Needs you number, the same as the computer's, with its groups.
  const needsYou = useNeedsYouCount();
  // #98 gap 7: a chat's questions row names the chat or repo, never "#0".
  const namedAsks = useReleaseFlag(HANDOFFS_FLAG);

  const snoozedTickets = data.snoozedTickets ?? [];
  const snoozedCount = data.snoozedNeeds.length + snoozedTickets.length + snoozedRows.length;

  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  const waiting = nowEntries.filter(
    (entry) =>
      entry.kind === "ticket" ||
      entry.reason === "waiting" ||
      entry.reason === "ticket" ||
      entry.reason === "failed",
  );
  const finished = nowEntries.filter(
    (entry) => entry.kind === "chat" && entry.reason === "finished",
  );
  const titleOf = (key: string) => byKey.get(key)?.title ?? "A chat";

  const afterUnsnooze = (change: Promise<unknown>) =>
    void change.then(() => Promise.all([refreshPhoneNow(), refreshNeeds()])).catch(failToast);
  const unsnooze = (threadId: string, item: string) =>
    afterUnsnooze(
      changeWorkItems(threadId, { op: "snooze", item, until: new Date().toISOString() }),
    );
  const backAt = (until: string) =>
    `Back ${new Date(until).toLocaleString(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    })} · tap to un-snooze`;

  const urgentRow = (row: UrgentRow) => {
    if (row.kind === "need") {
      const { need } = row;
      const where = needWhere(need);
      return (
        <li key={need.id}>
          <RowCard tone={row.red ? "red" : "amber"} onClick={() => setOpen(row)}>
            <span className="flex w-full items-center gap-1.5 text-xs">
              <TypeChip type={needType(need)} label={needLabel(need)} />
              <span className="min-w-0 truncate text-muted-foreground">
                {[
                  ...needSource(need),
                  // #90: the pinned Agent asks entry is item 0, shown by its name.
                  need.item
                    ? need.item.number === 0
                      ? need.item.title
                      : `#${need.item.number}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {need.maybeSettled ? <MaybeSettledTag /> : null}
              <span className="ms-auto">
                <WhereTag where={where} />
              </span>
            </span>
            <span className="line-clamp-1 text-sm font-semibold">
              {need.item?.title ?? need.text}
            </span>
            <span className="line-clamp-2 text-sm text-muted-foreground">
              {shortLinks(need.text)}
            </span>
            <span className="flex w-full items-center gap-1.5 text-xs text-muted-foreground">
              {where === "computer" ? (
                <span className="inline-flex min-w-0 items-center gap-1 opacity-60">
                  <MonitorIcon className="size-3 shrink-0" />
                  <span className="truncate">Actions at a computer · Snooze or Dismiss here</span>
                </span>
              ) : need.options.length > 0 ? (
                <span className="truncate">{need.options.join(" · ")}</span>
              ) : null}
              <span className="ms-auto shrink-0">{timeAgo(need.at, now)}</span>
            </span>
          </RowCard>
        </li>
      );
    }
    if (row.kind === "asks") {
      const count = row.chat.asks.length;
      return (
        <li key={`asks:${row.chat.threadId}`}>
          <RowCard tone="purple" onClick={() => setOpen(row)}>
            <span className="flex w-full items-center gap-2">
              <TypeBadge type="question" className="size-7" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">
                  {count} question{count === 1 ? "" : "s"} ·{" "}
                  {namedAsks ? askChatSource(row.chat) : (row.chat.chat ?? row.chat.app)}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  The agent is waiting on your answers
                </span>
                {row.chat.asks.some((ask) => ask.maybeSettled) ? <MaybeSettledTag /> : null}
              </span>
              <WhereTag where="phone" />
            </span>
          </RowCard>
        </li>
      );
    }
    if (row.kind === "chat")
      return (
        <li key={`chat:${row.key}`}>
          <RowCard tone="red" onClick={() => setOpen(row)}>
            <span className="flex w-full items-center gap-1.5 text-xs">
              <TypeChip type={row.reason} />
              <span className="min-w-0 truncate text-muted-foreground">{row.app}</span>
              <span className="ms-auto">
                <WhereTag where="phone" />
              </span>
            </span>
            <span className="line-clamp-1 text-sm font-semibold">{row.title}</span>
            <span className="text-xs text-muted-foreground">
              {row.reason === "approval"
                ? "The chat is waiting for your approval"
                : "The chat asked you something"}
            </span>
          </RowCard>
        </li>
      );
    const { ticket } = row;
    return (
      <li key={`hotfix:${ticket.id}`}>
        <RowCard tone="red" onClick={() => setOpen(row)}>
          <span className="flex w-full items-center gap-1.5 text-xs">
            <TypeChip type="hotfix" />
            <span className="min-w-0 truncate text-muted-foreground">
              {[
                ticket.app,
                ticket.who,
                ticket.agent
                  ? onMachine(
                      machineOf(
                        ticket.agent.environmentId,
                        ticket.agent.machine,
                        ticket.agent.threadId,
                      ),
                    )
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="ms-auto">
              <WhereTag where="phone" />
            </span>
          </span>
          <span className="line-clamp-1 text-sm font-semibold">{ticket.title}</span>
          <span className="line-clamp-2 text-sm text-muted-foreground">
            {shortLinks(ticketNext(ticket).next)}
          </span>
        </RowCard>
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar
        title={<h1>Now</h1>}
        detail={`${working.length} chat${working.length === 1 ? "" : "s"} working`}
        end={<PhoneMoreMenu />}
      />
      {/* Room at the end so the last row clears the New ticket button. */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-2 pb-24 *:shrink-0">
        {needsYou ? (
          <div aria-label="Needs you" className="flex flex-wrap items-baseline gap-2">
            <span className="text-base font-semibold">Needs you</span>
            <span className="rounded-full bg-destructive px-2 text-xs leading-5 text-white">
              {needsYou.total}
            </span>
            <NeedsGroupsLine count={needsYou} />
          </div>
        ) : null}
        <PhoneAlertsCard />
        <Section
          title="Urgent"
          tone="red"
          count={urgent.length}
          hint="Only you can unblock these. Each row says if you can do it from here."
        >
          {urgent.length === 0 ? (
            <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
              Nothing urgent.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">{urgent.map(urgentRow)}</ul>
          )}
        </Section>

        {data.toTest.length > 0 ? (
          <Section
            title="Ready to test"
            tone="muted"
            count={data.toTest.length}
            badge={<WhereTag where="computer" short />}
            hint="For when you're back at a computer."
          >
            <ul className="flex flex-col gap-3">
              {toTestByChat(data.toTest).map((group) => {
                const lines = testGroupLines(
                  group,
                  chatOf(group.threadId)?.title ?? null,
                  machineOf(group.environmentId, group.machine, group.threadId),
                );
                return (
                  <li key={group.threadId} className="flex flex-col gap-1.5">
                    <span className="flex min-w-0 flex-col px-1">
                      <span className="truncate text-sm font-semibold">{lines.title}</span>
                      {lines.detail ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {lines.detail}
                        </span>
                      ) : null}
                    </span>
                    <ul className="flex flex-col gap-1.5">
                      {group.rows.map((row) => (
                        <li key={row.id} className="flex items-center gap-1.5">
                          <div className="min-w-0 flex-1">
                            <RowCard
                              tone="plain"
                              onClick={() => openChat(row.threadId, row.environmentId)}
                            >
                              <span className="flex w-full items-start gap-1.5">
                                <TypeBadge type="test" className="size-5" />
                                <span className="line-clamp-2 text-sm font-medium">
                                  #{row.item.number} {row.item.title}
                                </span>
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {row.toTest} check{row.toTest === 1 ? "" : "s"} left
                              </span>
                            </RowCard>
                          </div>
                          <StatusButton
                            label={`#${row.item.number}`}
                            move="you"
                            onClick={() =>
                              setStatusOf({
                                threadId: row.threadId,
                                item: row.item,
                                status: "test",
                                move: "you",
                              })
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}

        {(data.reminders ?? []).length > 0 ? (
          <Section
            title="At your computer"
            tone="muted"
            count={(data.reminders ?? []).length}
            badge={<WhereTag where="computer" short />}
            hint="What you asked your phone to remind you of. It leaves once it's done, or clear it."
          >
            <ul className="flex flex-col gap-1.5">
              {(data.reminders ?? []).map((reminder) => (
                <li key={reminder.key} className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <RowCard
                      tone="plain"
                      onClick={() =>
                        reminder.threadId
                          ? openChat(reminder.threadId, reminder.environmentId)
                          : undefined
                      }
                    >
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        <BellRingIcon aria-hidden className="size-3.5 shrink-0" />
                        <span className="line-clamp-2">{reminder.text}</span>
                      </span>
                      <span className="line-clamp-1 text-xs text-muted-foreground">
                        {reminder.kind === "check" ? "Check" : "Raised"} ·{" "}
                        {[
                          reminder.chat ?? reminder.app,
                          reminder.number !== null
                            ? `#${reminder.number} ${reminder.title}`
                            : reminder.title,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </RowCard>
                  </div>
                  <button
                    type="button"
                    aria-label="Clear this reminder"
                    onClick={() =>
                      void clearReminder(reminder.key)
                        .then(() => refreshPhoneNow())
                        .catch(failToast)
                    }
                    className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
                  >
                    <XIcon className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <section className="rounded-xl border bg-card">
          <button
            type="button"
            aria-expanded={elseOpen}
            onClick={() => setElseOpen(!elseOpen)}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-3 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">Everything else</span>
              <span className="block text-xs text-muted-foreground">
                Working {working.length} · Finished {finished.length} · Waiting on you{" "}
                {waiting.length}
                {held.length > 0 ? ` · On hold ${held.length}` : ""}
                {snoozedCount > 0 ? ` · Snoozed ${snoozedCount}` : ""}
              </span>
            </span>
            {elseOpen ? (
              <ChevronDownIcon className="size-5 text-muted-foreground" />
            ) : (
              <ChevronRightIcon className="size-5 text-muted-foreground" />
            )}
          </button>
          {elseOpen ? (
            <div className="flex flex-col gap-4 border-t px-3 py-3">
              {waiting.length > 0 ? (
                <ElseGroup title={`Waiting on you (${waiting.length})`}>
                  {waiting.map((entry) =>
                    entry.kind === "ticket" ? (
                      <ElseRow
                        key={`t:${entry.ticket.id}`}
                        title={entry.ticket.title}
                        detail={`${entry.ticket.app} · ${entry.ticket.waitingFor}`}
                        onClick={() => links.open(entry.ticket.app, entry.ticket.id)}
                      />
                    ) : (
                      <ElseRow
                        key={entry.chat.key}
                        title={titleOf(entry.chat.key)}
                        detail={[
                          entry.app,
                          entry.detail ?? (entry.reason === "failed" ? "Failed" : null),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        onClick={() => openChat(entry.chat.threadId, entry.chat.environmentId)}
                      />
                    ),
                  )}
                </ElseGroup>
              ) : null}
              {held.length > 0 ? (
                <ElseGroup title={`On hold: waiting or parked (${held.length})`}>
                  {held.map((row) => (
                    <li key={row.id} className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openChat(row.threadId, row.environmentId)}
                        className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center rounded-md py-2 text-left active:bg-muted"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            #{row.item.number} {row.item.title}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[row.chat ?? row.app, row.reason].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </button>
                      <StatusButton
                        label={`#${row.item.number}`}
                        move={row.status}
                        onClick={() =>
                          setStatusOf({
                            threadId: row.threadId,
                            item: row.item,
                            status: row.status,
                            move: row.status,
                            hold: row.reason,
                          })
                        }
                      />
                    </li>
                  ))}
                </ElseGroup>
              ) : null}
              <ElseGroup title={`Working (${working.length})`}>
                {working.map((chat) => (
                  <ElseRow
                    key={chat.key}
                    title={titleOf(chat.key)}
                    detail={timeAgo(chat.at, now)}
                    onClick={() => openChat(chat.threadId, chat.environmentId)}
                  />
                ))}
              </ElseGroup>
              {finished.length > 0 ? (
                <ElseGroup title={`Finished, not opened (${finished.length})`}>
                  {finished.map((entry) =>
                    entry.kind === "chat" ? (
                      <ElseRow
                        key={entry.chat.key}
                        title={titleOf(entry.chat.key)}
                        detail={[entry.app, timeAgo(entry.chat.at, now)]
                          .filter(Boolean)
                          .join(" · ")}
                        onClick={() => openChat(entry.chat.threadId, entry.chat.environmentId)}
                      />
                    ) : null,
                  )}
                </ElseGroup>
              ) : null}
              {snoozedCount > 0 ? (
                <ElseGroup title={`Snoozed (${snoozedCount})`}>
                  {data.snoozedNeeds.map((need) => (
                    <ElseRow
                      key={need.id}
                      title={need.item.title}
                      detail={backAt(need.until)}
                      onClick={() => unsnooze(need.threadId, need.item.id)}
                    />
                  ))}
                  {snoozedTickets.map((ticket) => (
                    <ElseRow
                      key={`t:${ticket.id}`}
                      title={`Hot fix · ${ticket.title}`}
                      detail={backAt(ticket.until)}
                      onClick={() => afterUnsnooze(snoozeTicket(ticket, null))}
                    />
                  ))}
                  {snoozedRows.map((snooze) => (
                    <ElseRow
                      key={snooze.key}
                      title={`${snooze.detail} · ${snooze.title}`}
                      detail={backAt(snooze.until)}
                      onClick={() =>
                        afterUnsnooze(
                          snoozeRow({
                            key: snooze.key,
                            until: null,
                            rowAt: snooze.rowAt,
                            title: snooze.title,
                            detail: snooze.detail,
                          }),
                        )
                      }
                    />
                  ))}
                </ElseGroup>
              ) : null}
              <ElseRow
                title="Machines"
                detail="Health and updates"
                onClick={() => void navigate({ to: "/hub/$page", params: { page: "machines" } })}
              />
            </div>
          ) : null}
        </section>
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--fleet-tabbar-height)+0.75rem)] z-30 flex justify-center px-4">
        <button
          type="button"
          onClick={() => setNewTicket(true)}
          className="pointer-events-auto flex h-12 w-full max-w-md cursor-pointer items-center justify-center gap-2 rounded-full bg-primary text-base font-semibold text-primary-foreground shadow-lg active:scale-[0.98]"
        >
          <PlusIcon className="size-5" /> New ticket
        </button>
      </div>

      <NeedSheet row={open} now={now} onClose={() => setOpen(null)} />
      <ItemStatusSheet
        target={statusOf}
        onClose={() => setStatusOf(null)}
        onSaved={() => void Promise.all([refreshPhoneNow(), refreshNeeds()]).catch(failToast)}
      />
      {newTicket ? <PhoneNewTicket onClose={() => setNewTicket(false)} /> : null}
    </div>
  );
}

/** A row's status chip (#7): opens the picker to move the item. 44 px tall. */
function StatusButton(props: {
  readonly label: string;
  readonly move: StatusTarget["move"];
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-label={`Change the status of ${props.label}`}
      className="shrink-0 cursor-pointer rounded-full active:opacity-70"
    >
      <StatusPill move={props.move} size="touch" />
    </button>
  );
}

function ElseGroup(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {props.title}
      </h3>
      <ul className="flex flex-col">{props.children}</ul>
    </div>
  );
}

function ElseRow(props: {
  readonly title: string;
  readonly detail: string;
  readonly onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={props.onClick}
        className="flex w-full cursor-pointer items-center gap-2 rounded-md py-2 text-left active:bg-muted"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{props.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{props.detail}</span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  );
}

/** The phone home's ⋯ menu: pull requests, issues, machines, scheduled tasks, usage, settings. */
export function PhoneMoreMenu() {
  const navigate = useNavigate();
  const pullRequests = usePullRequestsSupported();
  const issues = useIssuesSupported();
  const more: ReadonlyArray<{ label: string; icon: ReactNode; open: () => void }> = [
    ...(pullRequests
      ? [
          {
            label: "Pull requests",
            icon: <PullRequestGlyph.pullRequest />,
            open: () =>
              void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
          },
        ]
      : []),
    ...(issues
      ? [
          {
            label: "Issues",
            icon: <CircleDotIcon />,
            open: () => void navigate({ to: "/issues", search: readIssueListPreferences() }),
          },
        ]
      : []),
    {
      label: "Machines",
      icon: <ServerIcon />,
      open: () => void navigate({ to: "/hub/$page", params: { page: "machines" } }),
    },
    {
      label: "Scheduled tasks",
      icon: <CalendarClockIcon />,
      open: () => void navigate({ to: "/hub/$page", params: { page: "scheduled" } }),
    },
    { label: "Usage", icon: <GaugeIcon />, open: () => void navigate({ to: "/usage" }) },
    { label: "Settings", icon: <SettingsIcon />, open: () => void navigate({ to: "/settings" }) },
  ];

  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label="More"
            className="flex size-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
          />
        }
      >
        <EllipsisIcon className="size-5" />
      </MenuTrigger>
      <MenuPopup align="end">
        {more.map((item) => (
          <MenuItem key={item.label} density="touch" className="min-h-11" onClick={item.open}>
            {item.icon}
            {item.label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
