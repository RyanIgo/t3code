import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ArrowRightLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  MessageSquareIcon,
  PlayIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";

import { Schema } from "effect";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useTerminalUiStateStore } from "../../terminalUiStateStore";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { useAppReach } from "./appProbe";
import type { CardChatState } from "./boardCards.logic";
import { chatStatus, chatTitle, type DeskItem, deskRef, deskTitle } from "./desk.logic";
import { type DeskNotes, focusedChat } from "./deskNotes.logic";
import { saveDeskFocus, saveNextStep } from "./deskNotesStore";
import { useSendToChat } from "./deskSend";
import { DeskHeading, openExternal, useMachineName } from "./DeskParts";
import {
  sheetIsIncomplete,
  type SheetSummary,
  sheetTurn,
  testPageUrl,
  uncheckedRows,
  useSheetDetail,
} from "./deskSheets";
import { formatFleetBoardAge, minuteTickToMs } from "./fleetBoard.logic";

const chatKeyOf = (chat: Pick<CardChatState, "environmentId" | "threadId">) =>
  `${chat.environmentId}:${chat.threadId}`;

const refOf = (chat: CardChatState) =>
  scopeThreadRef(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);

/** Puts text in a chat's message box (after anything already there), for Rigo to read and send. */
export function draftToChat(chat: CardChatState, text: string) {
  const store = useComposerDraftStore.getState();
  const ref = refOf(chat);
  const existing = store.getComposerDraft(ref)?.prompt ?? "";
  store.setPrompt(ref, existing.trim() ? `${existing}\n\n${text}` : text);
}

/** Opens T3's terminal under a chat, in that chat's folder on its machine. */
export function openChatTerminal(chat: CardChatState) {
  useTerminalUiStateStore.getState().setTerminalOpen(refOf(chat), true);
}

const itemLine = (item: DeskItem) => `${deskRef(item) ?? "this item"}: ${deskTitle(item)}`;

/** Moves an item to a chat (and tells that chat in its message box). */
export function moveFocus(item: DeskItem, chat: CardChatState) {
  if (!item.url) return;
  saveDeskFocus(item.url, chat.threadId);
  draftToChat(
    chat,
    `You're now on ${itemLine(item)} (${item.url}). Finish or park what you were doing first, then tell me where it stands.`,
  );
}

function since(nowMs: number, iso: string | null) {
  const age = formatFleetBoardAge(iso, nowMs);
  return age ? `active ${age} ago` : null;
}

/**
 * Fleet fork: who is on an item. The focused chat when one is recorded; otherwise the chat the
 * Desk guesses from links and branches, offered as a suggestion rather than claimed.
 */
export function OnItRow(props: {
  readonly item: DeskItem;
  readonly notes: DeskNotes;
  /** Every chat (settled ones too), to find the focused one. */
  readonly allChats: ReadonlyArray<CardChatState>;
  /** The chats the Desk links to this item, best guess first. */
  readonly related: ReadonlyArray<CardChatState>;
  readonly shown: CardChatState | null;
  readonly onShow: (chat: CardChatState) => void;
  /** More buttons for the row's right end (pin, new chat), so the window keeps one row. */
  readonly actions?: ReactNode;
}) {
  const nowMs = minuteTickToMs(useNowMinute());
  const focusId = props.item.url ? focusedChat(props.notes, props.item.url) : null;
  const focused = focusId
    ? (props.allChats.find((chat) => chat.threadId === focusId) ?? null)
    : null;
  const suggestion = focused ? null : (props.related[0] ?? null);
  const candidates = uniqueChats([
    ...(focused ? [focused] : []),
    ...props.related,
    ...props.allChats.filter((chat) => !chat.column || chat.column !== "done"),
  ]).slice(0, 12);
  const chat = focused ?? suggestion;
  const status = chat ? chatStatus(chat) : null;
  // Where the chat runs, so a terminal step (a sign-in, a restart) goes on the right machine.
  const machine = useMachineName(chat?.environmentId);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
      <Badge variant={focused ? "info" : "outline"} size="sm">
        {focused ? "On it" : suggestion ? "Suggested" : "No chat on it"}
      </Badge>
      {chat && status ? (
        <button
          type="button"
          className="flex min-w-0 cursor-pointer items-center gap-2 text-left text-sm"
          onClick={() => props.onShow(chat)}
        >
          <span className="truncate font-medium">{chatTitle(chat.title)}</span>
          {machine ? (
            <span className="shrink-0 text-xs text-muted-foreground">on {machine}</span>
          ) : null}
          <span className="shrink-0 text-xs text-muted-foreground">{since(nowMs, chat.since)}</span>
          <Badge variant={status.tone} size="sm">
            {status.label}
          </Badge>
        </button>
      ) : (
        <span className="text-xs text-muted-foreground">
          Start a chat on it, or put an open chat on it.
        </span>
      )}
      <span className="ms-auto flex shrink-0 items-center gap-1">
        {chat ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              openChatTerminal(chat);
              props.onShow(chat);
            }}
          >
            <SquareTerminalIcon />
            <span className="max-sm:sr-only">Terminal</span>
          </Button>
        ) : null}
        {suggestion ? (
          <Button size="xs" variant="secondary" onClick={() => moveFocus(props.item, suggestion)}>
            Put on this item
          </Button>
        ) : null}
        {props.item.url ? (
          <Menu>
            <MenuTrigger render={<Button variant="ghost" size="xs" />}>
              <ArrowRightLeftIcon />
              <span className="max-sm:sr-only">{focused ? "Move focus" : "Choose a chat"}</span>
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuGroup>
                <MenuGroupLabel>Who's on {deskRef(props.item) ?? "this item"}?</MenuGroupLabel>
                {candidates.map((entry) => (
                  <MenuCheckboxItem
                    key={chatKeyOf(entry)}
                    checked={focused !== null && chatKeyOf(entry) === chatKeyOf(focused)}
                    onCheckedChange={(checked) => {
                      if (checked) moveFocus(props.item, entry);
                      else if (props.item.url) saveDeskFocus(props.item.url, null);
                    }}
                  >
                    {chatTitle(entry.title)}
                  </MenuCheckboxItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        ) : null}
        {props.actions}
      </span>
    </div>
  );
}

function uniqueChats(chats: ReadonlyArray<CardChatState>): CardChatState[] {
  const seen = new Set<string>();
  return chats.filter((chat) => {
    const key = chatKeyOf(chat);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const spanDate = (iso: string) =>
  new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });

/**
 * Fleet fork: what a chat has worked on and what's left, from records rather than its memory:
 * the items it was put on, its PRs, the sheets it handed over, and its next step. One line until
 * opened, so the conversation keeps the window's width.
 */
export function WorkPanel(props: {
  readonly chat: CardChatState;
  readonly notes: DeskNotes;
  readonly items: ReadonlyArray<DeskItem>;
  readonly sheets: ReadonlyArray<SheetSummary>;
  /** The band above already shows the chat's next step. */
  readonly hideNext?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const key = props.chat.threadId;
  const work = props.notes.work[key];
  const byUrl = new Map(props.items.flatMap((item) => (item.url ? [[item.url, item]] : [])));
  const spans = work?.items ?? [];
  const current = spans.findLast((span) => span.until === null);
  const currentItem = current ? (byUrl.get(current.url) ?? null) : null;
  const sheets = props.sheets.filter((sheet) => sheet.thread?.threadId === props.chat.threadId);
  const openCriteria = currentItem?.story?.criteria.filter((criterion) => !criterion.done) ?? [];
  const merged = props.chat.pullRequests.filter((pr) => pr.state === "merged").length;
  const openPrs = props.chat.pullRequests.filter((pr) => pr.state === "open").length;
  const summary = [
    currentItem ? (deskRef(currentItem) ?? "item") : "Not on an item",
    props.chat.branch ? `⎇ ${props.chat.branch}` : null,
    props.chat.pullRequests.length > 0
      ? [openPrs ? `${openPrs} PR open` : null, merged ? `${merged} merged` : null]
          .filter(Boolean)
          .join(", ")
      : null,
    sheets[0] ? `sheet ${sheets[0].counts.pass} of ${sheets[0].counts.total} passed` : null,
    work?.next && !props.hideNext ? `next: ${work.next}` : null,
  ].filter(Boolean);
  const still: string[] = [
    ...(props.chat.asking ? [`Waits on you: a ${props.chat.asking}.`] : []),
    ...sheets.flatMap((sheet) => {
      const { fail, blocked } = sheet.counts;
      const left = uncheckedRows(sheet.counts);
      return [
        ...(fail + blocked > 0
          ? [`${sheet.title}: ${fail} failed, ${blocked} blocked (the chat fixes these).`]
          : []),
        ...(left > 0 ? [`${sheet.title}: ${left} checks for you to do.`] : []),
      ];
    }),
    ...openCriteria.map((criterion) => `Not done yet: ${criterion.text}`),
    ...props.chat.pullRequests
      .filter((pr) => pr.state === "open" && pr.checks === "failing")
      .map((pr) => `${pr.label}: checks failing.`),
  ];
  return (
    <section
      aria-label="Worked on and still to do"
      className="rounded-lg border border-border bg-muted/40 text-sm"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs text-muted-foreground"
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDownIcon className="size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon className="size-3.5 shrink-0" />
        )}
        <span className="truncate">{summary.join(" · ")}</span>
        {still.length > 0 ? (
          <Badge variant="warning" size="sm" className="ms-auto shrink-0">
            {still.length} to do
          </Badge>
        ) : null}
      </button>
      {open ? (
        <div className="grid grid-cols-1 gap-4 border-t border-border p-3 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <DeskHeading>Worked on</DeskHeading>
            {spans.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Nothing recorded yet. Put the chat on an item to start its record.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {spans.toReversed().map((span) => {
                  const item = byUrl.get(span.url);
                  return (
                    <li key={`${span.url}:${span.from}`} className="flex items-baseline gap-2">
                      <span className="min-w-0 truncate">
                        {item ? itemLine(item) : span.url.replace("https://github.com/", "")}
                      </span>
                      <span className="ms-auto shrink-0 text-2xs text-muted-foreground">
                        {spanDate(span.from)}
                        {span.until ? ` – ${spanDate(span.until)}` : " – now"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {props.chat.pullRequests.length > 0 ? (
              <>
                <DeskHeading>Pull requests</DeskHeading>
                <ul className="flex flex-col gap-1">
                  {props.chat.pullRequests.map((pr) => (
                    <li key={pr.url} className="flex items-center gap-2">
                      <button
                        type="button"
                        className="min-w-0 cursor-pointer truncate text-left hover:underline"
                        onClick={() => openExternal(pr.url)}
                      >
                        {pr.label}
                      </button>
                      <Badge
                        variant={pr.state === "merged" ? "success" : "outline"}
                        size="sm"
                        className="ms-auto"
                      >
                        {pr.state}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {sheets.length > 0 ? (
              <>
                <DeskHeading>Test sheets</DeskHeading>
                <ul className="flex flex-col gap-1">
                  {sheets.map((sheet) => (
                    <li key={sheet.id} className="flex items-center gap-2">
                      <span className="min-w-0 truncate">{sheet.title}</span>
                      <span className="ms-auto shrink-0 text-2xs text-muted-foreground">
                        {sheet.counts.pass} of {sheet.counts.total} passed
                        {sheet.counts.fail ? `, ${sheet.counts.fail} failed` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <DeskHeading>Still to do</DeskHeading>
            {still.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing recorded as left.</p>
            ) : (
              <ul className="flex list-disc flex-col gap-1 ps-4">
                {still.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            <DeskHeading>Next step</DeskHeading>
            {editing === null ? (
              <div className="flex items-baseline gap-2">
                <p className={work?.next ? "" : "text-xs text-muted-foreground"}>
                  {work?.next ?? "Not written down yet. The chat sets it with desk.mjs next."}
                </p>
                <Button
                  variant="ghost"
                  size="xs"
                  className="ms-auto"
                  onClick={() => setEditing(work?.next ?? "")}
                >
                  Edit
                </Button>
              </div>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  saveNextStep(key, editing);
                  setEditing(null);
                }}
              >
                <Input
                  aria-label="Next step"
                  size="sm"
                  value={editing}
                  onChange={(event) => setEditing(event.target.value)}
                />
                <Button size="xs" type="submit">
                  Save
                </Button>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Fleet fork: an item's review. The newest sheet that reviews it, with the running app's address,
 * its start command and the way back to the machine (the chat, its terminal), then the checks.
 */
/**
 * The top of the Test tab: what's needed from Rigo on this sheet, in bullets, and the one button
 * that starts it (Rigo, 2026-11-25: testing should show "what is needed from me, not a chat").
 */
function YourTestMove(props: {
  readonly sheet: SheetSummary;
  readonly host: string | null;
  readonly testUrl: string;
  readonly done: boolean;
  /** Goes straight to the Test page in this window. */
  readonly onStart?: (() => void) | undefined;
  readonly item: DeskItem;
  readonly openPrs: ReadonlyArray<{ readonly number: number; readonly url: string }>;
  /** The work chat that merges it when Rigo says so. */
  readonly lead: CardChatState | null;
  /** Other sheets on this story still waiting on Rigo. */
  readonly otherWaiting: number;
}) {
  const sendToChat = useSendToChat();
  const [merging, setMerging] = useState<"sent" | "failed" | null>(null);
  const { openPrs } = props;
  const prNames = openPrs.map((pr) => `#${pr.number}`).join(", ");
  const merge = async () => {
    if (!props.lead) return;
    const ok = await sendToChat(
      props.lead,
      `Merge approved: the test sheet "${props.sheet.title}" passed. Merge ${openPrs.map((pr) => pr.url).join(" and ")}: get its checks green and fix any conflict first (tell me in one line if something needs my call), merge it, then wrap up the story (close the issue, tick the criteria that hold, desk.mjs next ""). Reply in one line when it's merged.`,
    );
    setMerging(ok ? "sent" : "failed");
  };
  const { total, fail, blocked } = props.sheet.counts;
  const left = uncheckedRows(props.sheet.counts);
  const turn = sheetTurn(props.sheet);
  const yours = !props.done && turn === "rigo";
  const headline = props.done
    ? "Finished: nothing needed from you."
    : turn === "agent"
      ? `Sent back: the lead is fixing ${fail + blocked} ${fail + blocked === 1 ? "check" : "checks"}. Nothing needed from you now.`
      : turn === "clean"
        ? props.otherWaiting > 0
          ? `All ${total} checks passed here; ${props.otherWaiting} more ${props.otherWaiting === 1 ? "sheet waits" : "sheets wait"} on you (tabs below).`
          : openPrs.length > 0
            ? `All ${total} checks passed. Your move: merge ${prNames}.`
            : `All ${total} checks passed. Nothing to merge.`
        : `Your move: test ${left} of ${total} ${total === 1 ? "check" : "checks"}`;
  return (
    <section
      aria-label="What's needed from you"
      className={cn(
        "flex flex-col gap-2 rounded-lg border px-4 py-3",
        yours || (!props.done && turn === "clean" && openPrs.length > 0)
          ? "border-warning bg-warning/8"
          : "border-border bg-muted/40",
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <b className="text-base">{headline}</b>
        {!props.done && turn === "clean" && props.otherWaiting === 0 && openPrs.length > 0 ? (
          <span className="ms-auto flex flex-wrap items-center gap-2">
            {merging === "sent" ? (
              <span className="text-sm text-success-foreground">
                Sent: the lead is merging it and will reply in its chat.
              </span>
            ) : (
              <Button size="sm" disabled={!props.lead} onClick={() => void merge()}>
                Merge {prNames}
              </Button>
            )}
            {merging === "failed" ? (
              <span className="text-xs text-destructive-foreground">
                Couldn&apos;t reach the lead; try again or merge on GitHub.
              </span>
            ) : null}
            {openPrs[0] ? (
              <Button
                size="sm"
                variant="ghost"
                render={<a href={openPrs[0].url} target="_blank" rel="noopener" />}
              >
                Merge on GitHub ↗
              </Button>
            ) : null}
          </span>
        ) : null}
        {yours ? (
          props.onStart ? (
            <Button size="sm" className="ms-auto" onClick={props.onStart}>
              Start testing →
            </Button>
          ) : (
            <Button
              size="sm"
              className="ms-auto"
              render={<a href={props.testUrl} target="_blank" rel="noopener" />}
            >
              Start testing →
            </Button>
          )
        ) : null}
      </div>
    </section>
  );
}

const BRIEF_STEPS = ["Planned", "Build", "Test", "Merge", "Wrap up"] as const;

/**
 * Why Rigo is testing and what it proves, before he starts: the story, where it is, the
 * acceptance criteria and PRs under test, the checks, and what his Submit leads to. Bullets.
 */
function TestBrief(props: {
  readonly item: DeskItem;
  readonly sheet: SheetSummary;
  readonly detail: ReturnType<typeof useSheetDetail>;
  readonly host: string | null;
  readonly openPrs: ReadonlyArray<{ readonly number: number; readonly url: string }>;
  /** Testing is still under way; once the sheet passed, the brief is only the story and checks. */
  readonly testing: boolean;
}) {
  const { item, sheet, detail } = props;
  const criteria = item.story?.criteria ?? [];
  const prs = props.openPrs;
  const prNames = prs.map((pr) => `#${pr.number}`).join(", ");
  const rows = detail?.rows ?? [];
  const what = item.plain?.what ?? item.story?.text ?? null;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
        <DeskHeading>{props.testing ? "Why you're testing" : "The story"}</DeskHeading>
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
          {what ? <li>{what}</li> : null}
          {item.plain?.why ? <li>Why it matters: {item.plain.why}</li> : null}
          {item.story?.text && item.story.text !== what ? (
            <li className="text-muted-foreground">{item.story.text}</li>
          ) : null}
          {props.testing ? (
            <li>
              {prs.length > 0
                ? `The lead built it in ${prs.length === 1 ? "PR" : "PRs"} ${prNames}. Your test is the gate before it merges.`
                : "Your test is the gate before this work is merged."}
            </li>
          ) : null}
        </ul>
        <ol aria-label="Where the story is" className="mt-1 flex text-2xs">
          {BRIEF_STEPS.map((step) => {
            const at =
              BRIEF_STEPS.indexOf(step) -
              BRIEF_STEPS.indexOf(sheetTurn(sheet) === "clean" ? "Merge" : "Test");
            return (
              <li
                key={step}
                className={cn(
                  "-me-px flex-1 border border-border px-1.5 py-1 text-center",
                  at < 0 && "bg-success/10 text-muted-foreground",
                  at === 0 && "border-warning bg-warning/12 font-semibold",
                )}
              >
                {at < 0 ? "✓ " : ""}
                {step}
              </li>
            );
          })}
        </ol>
      </section>
      <section className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
        <DeskHeading>What it proves</DeskHeading>
        {criteria.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-sm">
            {criteria.map((criterion) => (
              <li key={criterion.text} className="flex gap-2">
                <span aria-hidden className="w-4 shrink-0 text-muted-foreground">
                  {criterion.done ? "✓" : "○"}
                </span>
                <span className="min-w-0">{criterion.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No acceptance criteria on the story; the checks below are the bar.
          </p>
        )}
      </section>
      <section className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
        <DeskHeading>
          The checks · {sheet.counts.total}
          {props.host ? ` · app on ${props.host}` : ""}
        </DeskHeading>
        {rows.length > 0 ? (
          <ol className="flex list-decimal flex-col gap-0.5 ps-5 text-sm">
            {rows.map((row, index) => {
              const result = row.id ? detail?.results[row.id] : undefined;
              return (
                <li key={row.id ?? `${index}:${row.title ?? ""}`}>
                  <span className="min-w-0">{row.title}</span>
                  {result ? (
                    <span className="ms-2 text-xs text-muted-foreground">({result})</span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">Loading the checks…</p>
        )}
      </section>
      {props.testing ? (
        <section className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
          <DeskHeading>After you submit</DeskHeading>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
            <li>Each check: open its link, mark Pass or Fail, and on a Fail say what you saw.</li>
            <li>
              All pass: a Merge button appears at the top of this tab; the lead merges and wraps the
              story up.
            </li>
            <li>Any fail: the lead fixes them and sends the sheet back; you retest only those.</li>
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function ReviewTab(props: {
  readonly item: DeskItem;
  readonly sheets: ReadonlyArray<SheetSummary>;
  readonly allChats: ReadonlyArray<CardChatState>;
  /** The chat to ask for a sheet when there isn't one. */
  readonly onChat: CardChatState | null;
  readonly onOpenChat: (chat: CardChatState) => void;
  /** Opens the Test page (sheet and app side by side) in place of this window. */
  readonly onStartTest?: ((sheetId: string) => void) | undefined;
  /** The open PRs this story ships in: linked ones, and ones its lead or sheet name. */
  readonly openPrs: ReadonlyArray<{ readonly number: number; readonly url: string }>;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  // The sheet waiting on Rigo first, so the headline and the tab's "your move" agree.
  const sheet =
    props.sheets.find((entry) => entry.id === chosen) ??
    props.sheets.find((entry) => sheetTurn(entry) === "rigo") ??
    props.sheets[0] ??
    null;
  const detail = useSheetDetail(sheet?.id ?? null);
  const done = props.item.status === "Done" || props.item.state !== "open";
  const sheetChat = sheet?.thread
    ? (props.allChats.find((chat) => chat.threadId === sheet.thread?.threadId) ?? null)
    : null;
  const chat = sheetChat ?? props.onChat;
  const ask = (text: string) => {
    if (!chat) return;
    draftToChat(chat, text);
    props.onOpenChat(chat);
  };
  if (!sheet) {
    return (
      <div className="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground">
        No test sheet for this yet. When the chat hands it over for testing, its sheet and the
        running app show here.
        {chat && !done ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              ask(
                `Hand ${itemLine(props.item)} over for testing: start the app on this machine's Tailscale address and publish a hub test sheet (t3-app-review skill) with the app block (url, start command, machine) and a link on every check.`,
              )
            }
          >
            Ask the chat for a test sheet
          </Button>
        ) : null}
      </div>
    );
  }
  // Only matters while there's testing to do; a passed sheet needs no way back to the app.
  const incomplete =
    detail && !done && sheetTurn(sheet) !== "clean" ? sheetIsIncomplete(detail) : false;
  const app = detail?.app ?? null;
  const pageUrl = new URL(`/a/${sheet.id}`, window.location.origin).toString();
  // The Test page: the sheet with its work chat, for the left half of the screen.
  const testUrl = testPageUrl(sheet.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <YourTestMove
        sheet={sheet}
        host={app?.machine ?? null}
        testUrl={testUrl}
        done={done}
        onStart={props.onStartTest ? () => props.onStartTest?.(sheet.id) : undefined}
        item={props.item}
        openPrs={props.openPrs}
        lead={chat}
        otherWaiting={
          props.sheets.filter((entry) => entry.id !== sheet.id && sheetTurn(entry) === "rigo")
            .length
        }
      />
      <TestBrief
        item={props.item}
        sheet={sheet}
        detail={detail}
        host={app?.machine ?? null}
        openPrs={props.openPrs}
        testing={!done && sheetTurn(sheet) !== "clean"}
      />
      <div className="flex flex-wrap items-center gap-1 max-sm:hidden">
        {props.sheets.length > 1
          ? props.sheets.map((entry) => (
              <Button
                key={entry.id}
                size="xs"
                variant={entry.id === sheet.id ? "secondary" : "ghost"}
                onClick={() => setChosen(entry.id)}
              >
                <span className="max-w-64 truncate">{entry.title}</span>
              </Button>
            ))
          : null}
        <span className="flex-1" />
        {/* The Test page: this review on its own tab, with the app in T3's browser beside it. */}
        <Button
          size="sm"
          variant="outline"
          render={<a href={testUrl} target="_blank" rel="noopener" />}
        >
          <ExternalLinkIcon />
          Open in a new tab
        </Button>
      </div>
      {incomplete ? (
        <section className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p>
            <b>Incomplete sheet.</b>{" "}
            {app?.url
              ? "Its checks have no links to open."
              : "It has no app address or start command, so there's no way back to the running app."}
          </p>
          <div className="flex flex-wrap gap-2">
            {chat && !done ? (
              <Button
                size="xs"
                onClick={() =>
                  ask(
                    `The test sheet ${pageUrl} is incomplete. Republish it with the same id (t3-artifacts skill): add the app block (url on this machine's Tailscale address, the one-line start command, machine) and a url or links on every check. Start the app first if it isn't running.`,
                  )
                }
              >
                Send back to the chat
              </Button>
            ) : null}
            {chat ? (
              <Button size="xs" variant="outline" onClick={() => props.onOpenChat(chat)}>
                Open chat
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}
      <p className="text-sm sm:hidden">
        Testing happens on a computer. This sheet is{" "}
        {sheet.counts.pass + sheet.counts.fail + sheet.counts.skip + sheet.counts.blocked} of{" "}
        {sheet.counts.total} checked
        {sheet.counts.fail ? `, ${sheet.counts.fail} failed` : ""}.
      </p>
      {app ? (
        <ReviewAppCard
          app={app}
          sheetTitle={sheet.title}
          done={done}
          chat={chat}
          onOpenChat={props.onOpenChat}
          onOpenTerminal={(target) => {
            openChatTerminal(target);
            props.onOpenChat(target);
          }}
          onAsk={ask}
        />
      ) : null}
    </div>
  );
}

/**
 * Fleet fork: the running app under review: its address, the command that starts it again, and
 * the work chat's way in (its conversation, its terminal on that machine, or asking it to start
 * the app). The Review tab and the Test page both show it above the sheet.
 */
export function ReviewAppCard(props: {
  readonly app: { readonly url: string; readonly start?: string; readonly machine?: string };
  readonly sheetTitle: string;
  /** The item is finished: no start command or asks. */
  readonly done: boolean;
  readonly chat: CardChatState | null;
  /** Opens the app somewhere other than a new tab (the Test page's browser). */
  readonly onOpenApp?: (url: string) => void;
  readonly onOpenChat: (chat: CardChatState) => void;
  readonly onOpenTerminal: (chat: CardChatState) => void;
  readonly onAsk: (text: string) => void;
}) {
  const { app, chat } = props;
  // A live site, not a dev copy: the sheet says so in place of a start command.
  const production = /^production\b/i.test(app.start?.trim() ?? "");
  // Folded by default: the start command and chat tools are for when the app is down.
  const [open, setOpen] = useLocalStorage("t3-fleet:app-card-open", false, Schema.Boolean);
  // After "Ask the chat to start it": check every few seconds and say when it answers.
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const reach = useAppReach(app.url, askedAt !== null ? 5_000 : 30_000, (next) => {
    if (askedAt === null || next !== "up") return;
    toastManager.add({ type: "success", title: "The app is running", description: app.url });
    setAskedAt(null);
  });
  const starting = askedAt !== null && reach !== "up";
  const host = (() => {
    try {
      return new URL(app.url).host.split(".")[0];
    } catch {
      return app.url;
    }
  })();
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-sm max-sm:hidden"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2">
        <span aria-hidden className="text-xs text-muted-foreground">
          {open ? "▾" : "▸"}
        </span>
        <span className="font-medium">App</span>
        {props.onOpenApp ? (
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              props.onOpenApp?.(app.url);
            }}
            className="min-w-0 cursor-pointer truncate text-start text-info-foreground underline-offset-2 hover:underline"
          >
            Open {host}
          </button>
        ) : (
          <a
            href={app.url}
            target="_blank"
            rel="noopener"
            onClick={(event) => event.stopPropagation()}
            className="min-w-0 truncate text-info-foreground underline-offset-2 hover:underline"
          >
            Open {host}
          </a>
        )}
        <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {production ? null : (
          <Badge
            size="sm"
            variant={
              starting
                ? "info"
                : reach === "up"
                  ? "success"
                  : reach === "down"
                    ? "error"
                    : "outline"
            }
          >
            {starting
              ? "Starting…"
              : reach === "up"
                ? "✓ Running"
                : reach === "down"
                  ? "Not answering"
                  : "Not checked"}
          </Badge>
        )}
        <span className="ml-auto shrink-0 text-2xs text-muted-foreground">
          {open
            ? ""
            : reach === "down"
              ? "Start it: open this"
              : "If it's down: start, chat, terminal"}
        </span>
      </summary>
      <div className="flex flex-col gap-2 pt-2 pb-1.5">
        <p className="min-w-0 truncate text-xs text-muted-foreground">{app.url}</p>
        {production ? (
          <p className="text-xs">
            Production: its links open in your own browser, where your passkey sign-in works.
            Nothing to start.
          </p>
        ) : null}
        {!production && (app.machine || app.start) ? (
          <p className="text-xs text-muted-foreground">
            {app.machine ? `On ${app.machine}. ` : ""}
            {app.start && !props.done ? "If it's down, start it with:" : ""}
          </p>
        ) : null}
        {app.start && !props.done && !production ? (
          <div className="flex min-w-0 items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-background px-2 py-1 text-xs whitespace-nowrap">
              {app.start}
            </code>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(app.start ?? "").then(
                  () => toastManager.add({ type: "success", title: "Start command copied" }),
                  () => undefined,
                );
              }}
            >
              <CopyIcon />
              Copy
            </Button>
          </div>
        ) : null}
        {chat && !props.done && !production ? (
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => props.onOpenChat(chat)}>
              <MessageSquareIcon />
              Open chat
            </Button>
            <Button size="xs" variant="outline" onClick={() => props.onOpenTerminal(chat)}>
              <SquareTerminalIcon />
              Open terminal
            </Button>
            <Button
              size="xs"
              disabled={starting}
              onClick={() => {
                setAskedAt(Date.now());
                props.onAsk(
                  `The app for "${props.sheetTitle}" isn't answering at ${app.url}. Start it again${app.start ? ` (${app.start})` : ""}, check that ${app.url} answers, then reply in one line: "Running: ${app.url}" (or what's stopping it).`,
                );
              }}
            >
              <PlayIcon />
              {starting ? "Starting… the card says when it's up" : "Ask the chat to start it"}
            </Button>
          </div>
        ) : null}
      </div>
    </details>
  );
}
