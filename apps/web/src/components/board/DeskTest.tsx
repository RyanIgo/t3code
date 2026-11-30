/**
 * Fleet fork: the Test page, one T3 page for testing an item. Left: the test sheet with the work
 * chat that made it (feedback with screenshots, or the whole conversation) and that chat's
 * integrated terminal. Right: the chat's integrated browser with the app, which every link
 * clicked on the left opens in. Submitting the sheet sends the results to the work chat.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { ImagePlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { openUrlInPreview } from "~/browser/openFileInPreview";
import { readThreadPreviewState } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { useThreadRunningTerminalIds } from "~/state/terminalSessions";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "~/terminalUiStateStore";
import { DEFAULT_THREAD_TERMINAL_HEIGHT } from "~/types";
import ChatView from "../ChatView";
import { ChatPeekContext, ChatWorkbenchContext } from "../chat/ChatEmbedContext";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import type { CardChatState } from "./boardCards.logic";
import { chatStatus, chatTitle, type DeskItem, deskRef, deskTitle } from "./desk.logic";
import type { DeskNotes } from "./deskNotes.logic";
import { useSendToChat } from "./deskSend";
import { openSplitScreen } from "./DeskParts";
import {
  closeSheet,
  completeSheetAsk,
  sheetIsIncomplete,
  type SheetSummary,
  testPageUrl,
  useSheetDetail,
  useSheetRelay,
} from "./deskSheets";
import { LiveStatus, SentState, StageBar } from "./DeskStage";
import { isDevAddress, sheetPrs } from "./deskStage.logic";
import { openChatTerminal, ReviewAppCard } from "./DeskWork";
import { uploadPicture } from "./deskStore";

/** Sheets whose app was opened in the browser already, so a re-render doesn't open it again. */
const openedApps = new Set<string>();

function sessionUrl(snapshot: { readonly navStatus: { readonly _tag: string } }): string | null {
  return "url" in snapshot.navStatus && typeof snapshot.navStatus.url === "string"
    ? snapshot.navStatus.url
    : null;
}

/** Opens a URL in the chat's integrated browser (its tab for that URL if it has one). */
export function useThreadBrowser(threadRef: ScopedThreadRef | null) {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  return async (url: string) => {
    if (!threadRef || !isDevAddress(url)) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    const existing = Object.values(readThreadPreviewState(threadRef).sessions).find(
      (session) => sessionUrl(session) === url,
    );
    if (existing) {
      useRightPanelStore.getState().openBrowser(threadRef, existing.tabId);
      return;
    }
    const result = await openUrlInPreview({ threadRef, url, openPreview });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "Could not open it in the browser",
        description: "Check that the chat's machine can reach the address, then try again.",
      });
    }
  };
}

export function TestPage(props: {
  readonly sheetId: string;
  readonly sheet: SheetSummary | null;
  readonly item: DeskItem | null;
  /** The work chat that made the sheet (or the item's chat): where feedback goes. */
  readonly chat: CardChatState | null;
  /** Chats to fall back on when the sheet's own chat isn't known (a subagent published it). */
  readonly chats: ReadonlyArray<CardChatState>;
  /** Last resort: the app's planner, which can start the app and pass feedback on. */
  readonly planner: CardChatState | null;
  readonly notes: DeskNotes;
  readonly onBack: () => void;
}) {
  const sendToChat = useSendToChat();
  const detail = useSheetDetail(props.sheetId);
  const frame = useRef<HTMLIFrameElement>(null);
  const [conversation, setConversation] = useState(false);
  const [text, setText] = useState("");
  const [blocker, setBlocker] = useState(false);
  // Folded to one line so the sheet keeps the screen; opens on a click or a pasted screenshot.
  const [writing, setWriting] = useState(false);
  const [uploading, setUploading] = useState(0);
  // A sheet published by a subagent names a thread that isn't a chat; the chat working in the
  // folder the app starts from is the one that can fix it, on the machine its terminal opens on.
  const start = detail?.app?.start ?? "";
  const workChat =
    props.chat ??
    props.chats.find((entry) => entry.worktree && start.includes(entry.worktree)) ??
    null;
  const chat = workChat ?? props.planner;
  const threadRef = chat
    ? scopeThreadRef(chat.environmentId as EnvironmentId, chat.threadId as ThreadId)
    : null;
  const openInBrowser = useThreadBrowser(threadRef);
  const terminal = useTerminalUiStateStore((state) =>
    selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef),
  );
  const terminalBig = terminal.terminalHeight > DEFAULT_THREAD_TERMINAL_HEIGHT * 1.5;
  // Commands still running in the chat's terminals (a dev server, a build), as T3's sidebar shows.
  const running = useThreadRunningTerminalIds({
    environmentId: threadRef?.environmentId ?? null,
    threadId: threadRef?.threadId ?? null,
  }).length;
  const runningLabel = running > 0 ? ` · ${running} running` : "";
  const showTerminal = (open: boolean) => {
    if (threadRef) useTerminalUiStateStore.getState().setTerminalOpen(threadRef, open);
  };
  // Expanded takes most of the page (the drawer caps it at three quarters); shrunk is T3's default.
  const sizeTerminal = () => {
    if (!threadRef) return;
    useTerminalUiStateStore
      .getState()
      .setTerminalHeight(
        threadRef,
        terminalBig ? DEFAULT_THREAD_TERMINAL_HEIGHT : Math.floor(window.innerHeight * 0.75),
      );
  };
  const title = props.sheet?.title ?? "Test sheet";
  const counts = props.sheet?.counts;
  const checked = counts ? counts.pass + counts.fail + counts.skip + counts.blocked : 0;
  // The chat's last turn, as plain text: links keep their words, emphasis marks go.
  const lastSaid = (chat ? props.notes.work[chat.threadId]?.report?.text : undefined)
    ?.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#]+/g, "");
  const appUrl = detail?.app?.url ?? null;

  // Dev opens beside the sheet in T3's browser; Live (production data, his sign-ins) opens split
  // screen in his own browser. Either can switch: T3's streamed browser can be slow.
  const [view, setView] = useState<"beside" | "split" | null>(null);
  const shown = view ?? (detail?.where?.env === "live" ? "split" : "beside");
  const openSplit = (url: string) => {
    if (openSplitScreen(url) === "snap") {
      toastManager.add({
        type: "info",
        title: "Opened in your browser",
        description: "Snap it to the right half: Windows key + →.",
      });
    }
  };
  const showView = (next: "beside" | "split") => {
    setView(next);
    if (next === "split" && appUrl) openSplit(appUrl);
    if (next === "beside" && appUrl) void openInBrowser(appUrl);
  };
  // Links from the sheet follow the mode: T3's browser beside, or his own browser split screen.
  const openLink = (url: string) => (shown === "split" ? openSplit(url) : void openInBrowser(url));

  // Submitted: the page stays and shows the chat working on the results, then its reply.
  const [sentAt, setSentAt] = useState<string | null>(null);
  useSheetRelay(
    frame,
    chat,
    title,
    (url) => openLink(url),
    () => setSentAt(new Date().toISOString()),
  );

  const openApp = useEffectEvent((url: string) => openLink(url));
  // The app under test opens in the browser once, when the page first shows this sheet.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the app in the chat's browser once per sheet
  useEffect(() => {
    if (!appUrl || !chat || openedApps.has(props.sheetId)) return;
    openedApps.add(props.sheetId);
    openApp(appUrl);
  }, [appUrl, chat, props.sheetId]);

  // Screenshots go to the hub and into the message as markdown, so the chat can open them.
  const attach = async (files: ReadonlyArray<File>) => {
    const images = files.filter((entry) => entry.type.startsWith("image/"));
    if (images.length === 0) return;
    setUploading((count) => count + images.length);
    for (const image of images) {
      try {
        const url = await uploadPicture(image);
        setText(
          (current) =>
            `${current}${current && !current.endsWith("\n") ? "\n" : ""}![${image.name || "screenshot"}](${url})\n`,
        );
      } catch (error) {
        toastManager.add({
          type: "error",
          title: "Couldn't attach the screenshot",
          description: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setUploading((count) => count - 1);
      }
    }
  };
  const send = async () => {
    if (!chat || !text.trim()) return;
    const ok = await sendToChat(
      chat,
      [
        blocker
          ? `BLOCKER from testing "${title}": stop what you're doing and fix this first.`
          : `Feedback from testing "${title}":`,
        "",
        text.trim(),
        ...(text.includes("](http")
          ? ["", "It has screenshots: download each link (curl -o) and look at it."]
          : []),
      ].join("\n"),
    );
    if (ok) {
      setText("");
      setWriting(false);
      setBlocker(false);
      toastManager.add({
        type: "success",
        title: "Sent to the chat",
        description: "Open the conversation to follow its reply.",
      });
    } else {
      toastManager.add({ type: "error", title: "Couldn't reach the chat" });
    }
  };

  // One row: in the chat's header when there's a chat, on its own otherwise.
  const more = [
    ...(threadRef && terminal.terminalOpen
      ? [
          { label: terminalBig ? "Shrink terminal" : "Expand terminal", onClick: sizeTerminal },
          { label: `Hide terminal${runningLabel}`, onClick: () => showTerminal(false) },
        ]
      : []),
    ...(chat
      ? [
          {
            label: conversation ? "Back to the sheet" : "The chat that built it",
            onClick: () => setConversation(!conversation),
          },
        ]
      : []),
  ];
  const bar = (
    <StageBar
      stage="Test"
      title={
        props.item
          ? `${deskRef(props.item) ?? ""} ${deskTitle(props.item)}`
          : title.replace(/^(?:test sheet|review)\s*[—–-]\s*/i, "")
      }
      app={props.item?.app ?? null}
      address={testPageUrl(props.sheetId)}
      more={more}
      onBoard={props.onBack}
    >
      {counts ? (
        <Badge variant={counts.fail > 0 ? "error" : "outline"} size="sm">
          {checked} of {counts.total} checked{counts.fail ? ` · ${counts.fail} failed` : ""}
        </Badge>
      ) : null}
      {detail?.where ? (
        <Badge variant={detail.where.env === "live" ? "error" : "outline"} size="sm">
          {detail.where.env === "live" ? "Live data" : "Dev"}
        </Badge>
      ) : null}
      {conversation ? (
        <Button size="xs" variant="outline" onClick={() => setConversation(false)}>
          Back to the sheet
        </Button>
      ) : null}
      {appUrl ? (
        <span className="inline-flex overflow-hidden rounded-md border border-border">
          {(["beside", "split"] as const).map((option) => (
            <Button
              key={option}
              size="xs"
              variant={shown === option ? "default" : "ghost"}
              aria-pressed={shown === option}
              onClick={() => showView(option)}
            >
              {option === "beside" ? "Beside" : "Split screen"}
            </Button>
          ))}
        </span>
      ) : null}
      {threadRef && !terminal.terminalOpen ? (
        <Button
          size="xs"
          variant={running > 0 ? "outline" : "ghost"}
          onClick={() => showTerminal(true)}
        >
          Terminal{runningLabel}
        </Button>
      ) : null}
    </StageBar>
  );

  const sheet: ReactNode = (
    <>
      {props.sheet?.closedAt ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-sm">
          <span>Closed: this sheet is off the Board.</span>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void closeSheet(props.sheetId, false).then((ok) =>
                toastManager.add(
                  ok
                    ? { type: "success", title: "Sheet reopened" }
                    : { type: "error", title: "Couldn't reopen the sheet" },
                ),
              )
            }
          >
            Reopen
          </Button>
        </div>
      ) : null}
      {detail && sheetIsIncomplete(detail) ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          <span>
            <b>No way to run it:</b>{" "}
            {detail.app?.url && !detail.app.start
              ? "this sheet doesn't give the command that starts the app."
              : detail.app?.url
                ? "its checks have no links to open."
                : "this sheet doesn't say where the app runs or how to start it."}
          </span>
          {props.chat ? (
            <Button
              size="xs"
              onClick={() => {
                const chat = props.chat;
                if (!chat) return;
                void sendToChat(
                  chat,
                  completeSheetAsk(
                    new URL(`/a/${props.sheetId}`, window.location.origin).toString(),
                  ),
                ).then((ok) =>
                  toastManager.add(
                    ok
                      ? { type: "success", title: "Asked the chat to add it" }
                      : { type: "error", title: "Couldn't send it" },
                  ),
                );
              }}
            >
              Ask the chat to add it
            </Button>
          ) : (
            <span className="text-muted-foreground">No chat is linked to this sheet.</span>
          )}
        </div>
      ) : null}
      {detail?.where?.env === "live" ? (
        <div className="shrink-0 px-3 pt-3">
          <LiveStatus
            prs={sheetPrs(
              title,
              [
                ...detail.rows,
                ...(props.item?.pullRequests ?? []).map((pull) => ({ url: pull.url })),
              ],
              props.item?.repo?.split("/")[0] ?? null,
            )}
            preview={
              appUrl && isDevAddress(appUrl)
                ? (new URL(appUrl).hostname.split(".")[0] ?? null)
                : null
            }
            passed={
              counts !== undefined &&
              counts.total > 0 &&
              counts.fail + counts.blocked === 0 &&
              counts.pass + counts.skip >= counts.total
            }
          />
        </div>
      ) : null}
      {sentAt ? (
        <div className="shrink-0 px-3 pt-3">
          <SentState
            at={sentAt}
            what="your results"
            who={chat ? chatTitle(chat.title) : "The chat"}
            chat={chat}
            onOpenResult={() => setConversation(true)}
            onNext={props.onBack}
          />
        </div>
      ) : null}
      {detail?.app ? (
        <div className="shrink-0 px-3 pt-3">
          <ReviewAppCard
            app={detail.app}
            sheetTitle={title}
            done={false}
            chat={chat}
            onOpenApp={(url) => void openInBrowser(url)}
            onOpenChat={() => setConversation(true)}
            onOpenTerminal={(target) => openChatTerminal(target)}
            onAsk={(message) => {
              if (!chat) return;
              void sendToChat(chat, message).then((ok) =>
                toastManager.add(
                  ok
                    ? { type: "success", title: "Asked the chat to start the app" }
                    : { type: "error", title: "Couldn't reach the chat" },
                ),
              );
            }}
          />
        </div>
      ) : null}
      {/* The hub serves artifact pages under its own CSP sandbox; they save through its API. */}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- the hub sandboxes /a/ pages itself */}
      <iframe
        ref={frame}
        key={props.sheetId}
        title={title}
        src={`/a/${props.sheetId}`}
        onLoad={() =>
          frame.current?.contentWindow?.postMessage({ type: "t3-host:opens-links" }, "*")
        }
        className="mt-2 min-h-0 w-full flex-1 border-0 border-t border-border bg-background"
      />
      <section
        aria-label="Feedback to the work chat"
        className="flex shrink-0 flex-col gap-1.5 border-t border-border bg-card px-3 py-2"
      >
        {chat && !writing && !text ? (
          <button
            type="button"
            onClick={() => setWriting(true)}
            className="flex min-w-0 cursor-pointer items-center gap-1.5 truncate text-left text-xs"
          >
            <span aria-hidden>▸</span>
            <b className="font-semibold">
              Feedback to {workChat ? chatTitle(chat.title) : "the planner"}
            </b>
            <span className="truncate text-muted-foreground">
              · {chatStatus(chat).label} · what's wrong or missing, with a screenshot
            </span>
          </button>
        ) : chat ? (
          <>
            <span className="truncate text-xs">
              <button
                type="button"
                aria-label="Fold the feedback box"
                onClick={() => setWriting(false)}
                className="mr-1.5 cursor-pointer"
              >
                ▾
              </button>
              <b className="font-semibold">
                Feedback to {workChat ? chatTitle(chat.title) : "the planner"}
              </b>
              {workChat ? null : (
                <span className="text-muted-foreground">
                  {" · "}No work chat is recorded for this sheet, so this goes to the planner, which
                  passes it on.
                </span>
              )}
              <span className="text-muted-foreground"> · {chatStatus(chat).label}</span>
            </span>
            {lastSaid ? (
              <p className="line-clamp-2 text-xs text-muted-foreground">Last said: {lastSaid}</p>
            ) : null}
            <Textarea
              aria-label="Feedback for the chat"
              rows={2}
              autoFocus
              placeholder="What's wrong or missing? Paste or drop a screenshot to show it."
              value={text}
              onChange={(event) => setText(event.target.value)}
              onPaste={(event) => {
                const files = [...event.clipboardData.files];
                if (files.some((entry) => entry.type.startsWith("image/"))) {
                  event.preventDefault();
                  void attach(files);
                }
              }}
              onDrop={(event) => {
                const files = [...event.dataTransfer.files];
                if (files.length > 0) {
                  event.preventDefault();
                  void attach(files);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                <Checkbox checked={blocker} onCheckedChange={(next) => setBlocker(next === true)} />
                Blocker: fix this first
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">
                <ImagePlusIcon className="size-3.5" aria-hidden />
                Add screenshot
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    void attach([...(event.target.files ?? [])]);
                    event.target.value = "";
                  }}
                />
              </label>
              {uploading > 0 ? (
                <span className="text-xs text-muted-foreground">Attaching {uploading}…</span>
              ) : null}
              <span className="flex-1" />
              <Button
                size="sm"
                variant={blocker ? "destructive" : "default"}
                disabled={!text.trim() || uploading > 0}
                onClick={() => void send()}
              >
                {blocker ? "Send blocker" : "Send feedback"}
              </Button>
            </div>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            No chat is recorded for this sheet: ask the planner which chat made it.
          </span>
        )}
      </section>
    </>
  );

  if (!chat) {
    return (
      <div className="flex h-dvh min-h-0 flex-col bg-background">
        <div className="flex shrink-0 border-b border-border px-3 py-2">{bar}</div>
        {sheet}
      </div>
    );
  }
  // The work chat's own T3 page, with the sheet in place of the conversation: its terminal and
  // its integrated browser (the app) stay where T3 puts them.
  return (
    <ChatPeekContext value>
      <ChatWorkbenchContext value={{ bar, content: conversation ? null : sheet }}>
        <ChatView
          key={`${chat.environmentId}:${chat.threadId}`}
          environmentId={chat.environmentId as EnvironmentId}
          threadId={chat.threadId as ThreadId}
          routeKind="server"
          reserveTitleBarControlInset={false}
        />
      </ChatWorkbenchContext>
    </ChatPeekContext>
  );
}
