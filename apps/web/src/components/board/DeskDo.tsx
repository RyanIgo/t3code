/**
 * Fleet fork: the Do page, one T3 page for doing a planner's to-do, laid out like the Test page.
 * Left: the to-do (why, steps, links, Done, Ask). Right: the planner chat's browser, which the
 * to-do's links open in as tabs; sign-in sites (a passkey can't reach a headless browser) open
 * in his own browser instead.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { type ReactNode, useState } from "react";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useThreadRunningTerminalIds } from "~/state/terminalSessions";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "~/terminalUiStateStore";
import { DEFAULT_THREAD_TERMINAL_HEIGHT } from "~/types";
import ChatView from "../ChatView";
import { ChatPeekContext, ChatWorkbenchContext } from "../chat/ChatEmbedContext";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import type { CardChatState } from "./boardCards.logic";
import type { DeskItem } from "./desk.logic";
import type { DeskPr } from "./deskPrs.logic";
import type { DeskNotes, PlannerTodo } from "./deskNotes.logic";
import { toastManager } from "../ui/toast";
import { openSplitScreen } from "./DeskParts";
import { doPageUrl } from "./deskChat.logic";
import { SentState, StageBar } from "./DeskStage";
import { TodoBody } from "./DeskSprintCockpit";
import { isDevAddress } from "./deskStage.logic";
import { useThreadBrowser } from "./DeskTest";

/** A page the hub serves (/a/<id>), shown inside the Do page rather than in a browser. */
function isHubPage(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith("/a/");
  } catch {
    return false;
  }
}

export function DoPage(props: {
  readonly todo: PlannerTodo;
  readonly planner: CardChatState | null;
  readonly items: ReadonlyArray<DeskItem>;
  readonly prs: ReadonlyArray<DeskPr>;
  readonly notes: DeskNotes;
  readonly nowMs: number;
  readonly chatsFor: (item: DeskItem) => ReadonlyArray<CardChatState>;
  readonly onOpenChat: (chat: CardChatState) => void;
  readonly onOpenPr: (pr: DeskPr) => void;
  readonly onOpenItem: (item: DeskItem) => void;
  readonly onBack: () => void;
  /** Set once he pressed Done: the page shows Sent and the planner working instead of the steps. */
  readonly sentAt: string | null;
  readonly onSent: (at: string) => void;
}) {
  const { planner } = props;
  const [conversation, setConversation] = useState(false);
  const threadRef = planner
    ? scopeThreadRef(planner.environmentId as EnvironmentId, planner.threadId as ThreadId)
    : null;
  const openInBrowser = useThreadBrowser(threadRef);
  // Hub pages (draft text, maps, sheets) show inside this page, in his own browser, so their
  // Copy buttons reach his clipboard; the chat's browser runs on another machine.
  const [page, setPage] = useState<string | null>(
    () => (props.todo.line.links ?? []).find(isHubPage) ?? null,
  );
  // On a narrow window (his half of a split screen) the page stacks above the to-do, never hidden.
  const showPage = (url: string) => setPage(url);
  // The site the steps happen on (Precon, an admin page): his own browser on the right half, so
  // the steps stay on the left. Not GitHub (issues are agent-only) and not hub pages.
  const rightUrl =
    (props.todo.line.links ?? []).find(
      (url) => !isHubPage(url) && !/^https:\/\/github\.com\//.test(url),
    ) ?? null;
  const rightLink = rightUrl
    ? {
        url: rightUrl,
        open: () => {
          if (openSplitScreen(rightUrl) === "snap") {
            toastManager.add({
              type: "info",
              title: "Opened in your browser",
              description:
                "Snap it right with Windows key + →, and this window left with Windows key + ←. The steps stack on the left.",
            });
          }
        },
      }
    : null;
  const open = (url: string) => {
    if (isHubPage(url)) showPage(url);
    else void openInBrowser(url);
  };
  const terminal = useTerminalUiStateStore((state) =>
    selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef),
  );
  // Commands still running in the chat's terminals (a dev server, a build), as T3's sidebar shows.
  const running = useThreadRunningTerminalIds({
    environmentId: threadRef?.environmentId ?? null,
    threadId: threadRef?.threadId ?? null,
  }).length;
  const runningLabel = running > 0 ? ` · ${running} running` : "";
  const showTerminal = (open: boolean) => {
    if (threadRef) useTerminalUiStateStore.getState().setTerminalOpen(threadRef, open);
  };
  const terminalBig = terminal.terminalHeight > DEFAULT_THREAD_TERMINAL_HEIGHT * 1.5;
  const sizeTerminal = () => {
    if (!threadRef) return;
    useTerminalUiStateStore
      .getState()
      .setTerminalHeight(
        threadRef,
        terminalBig ? DEFAULT_THREAD_TERMINAL_HEIGHT : Math.floor(window.innerHeight * 0.75),
      );
  };
  const panelOpen = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).isOpen,
  );
  // The planner chat's right panel: its browser tabs, files and terminals, as on the Test page.
  const showPanel = (open: boolean) => {
    if (!threadRef) return;
    if (open) useRightPanelStore.getState().openBrowser(threadRef, null);
    else useRightPanelStore.getState().close(threadRef);
  };

  const more = [
    ...(threadRef && terminal.terminalOpen
      ? [
          { label: terminalBig ? "Shrink terminal" : "Expand terminal", onClick: sizeTerminal },
          { label: `Hide terminal${runningLabel}`, onClick: () => showTerminal(false) },
        ]
      : []),
    ...(threadRef
      ? [
          {
            label: panelOpen ? "Hide side panel" : "Side panel",
            onClick: () => showPanel(!panelOpen),
          },
        ]
      : []),
    ...(planner
      ? [
          {
            label: conversation ? "Back to the to-do" : "Planner chat",
            onClick: () => setConversation(!conversation),
          },
        ]
      : []),
  ];
  const bar = (
    <StageBar
      stage="Do"
      title={props.todo.line.text}
      app={props.todo.app}
      address={doPageUrl(props.todo.threadId, props.todo.line.text)}
      more={more}
      onBoard={props.onBack}
    >
      {conversation ? (
        <Button size="xs" variant="outline" onClick={() => setConversation(false)}>
          Back to the to-do
        </Button>
      ) : null}
      {rightLink ? (
        <Button size="xs" variant="outline" onClick={rightLink.open}>
          Split screen
        </Button>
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

  const brief: ReactNode = (
    <div
      className={cn(
        "min-h-0 overflow-y-auto scrollbar-gutter-both",
        page ? "w-[min(36rem,45%)] shrink-0 max-lg:w-full" : "flex-1",
      )}
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-3 p-4">
        <TodoBody
          todo={props.todo}
          planner={planner}
          items={props.items}
          prs={props.prs}
          notes={props.notes}
          nowMs={props.nowMs}
          chatsFor={props.chatsFor}
          onOpenChat={props.onOpenChat}
          onOpenPr={props.onOpenPr}
          onOpenItem={props.onOpenItem}
          onClose={props.onBack}
          onSent={props.onSent}
          threadRef={threadRef ?? undefined}
          onOpenLink={open}
          pageBeside={page}
          rightLink={page ? rightLink : null}
          inlinePage={
            page ? (
              // Narrow window (his half of a split screen): the instructions stack here, under
              // Your move, instead of disappearing with the page beside.
              // oxlint-disable-next-line react/iframe-missing-sandbox -- the hub sandboxes /a/ pages itself
              <iframe
                key={page}
                title="Instructions"
                src={page}
                allow="clipboard-write"
                className="h-[75vh] w-full rounded-md border border-border bg-background lg:hidden"
              />
            ) : null
          }
          opensLabel={(url) =>
            isHubPage(url)
              ? url === page
                ? "Showing beside"
                : "Opens beside"
              : threadRef && isDevAddress(url)
                ? "Opens in the browser panel"
                : "Opens in your browser ↗"
          }
        />
      </div>
    </div>
  );
  const body: ReactNode = props.sentAt ? (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex max-w-2xl flex-col gap-3 p-4">
        <span className="text-sm font-medium">Nothing needed from you</span>
        <SentState
          at={props.sentAt}
          what={`Done on "${props.todo.line.text}"`}
          who="Planner"
          chat={planner}
          onNext={props.onBack}
          {...(planner ? { onOpenResult: () => setConversation(true) } : {})}
        />
      </div>
    </div>
  ) : (
    <div
      className="flex min-h-0 flex-1"
      // Links in the steps and answers: hub pages show beside, not in the chat's browser.
      onClickCapture={(event) => {
        const anchor = (event.target as HTMLElement).closest("a");
        if (!anchor?.href || !isHubPage(anchor.href)) return;
        event.preventDefault();
        event.stopPropagation();
        showPage(anchor.href);
      }}
    >
      {brief}
      {page ? (
        <section
          aria-label="Page beside the to-do"
          className="flex min-h-0 min-w-0 flex-1 flex-col border-s border-border max-lg:hidden"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-xs">
            <span className="min-w-0 flex-1 truncate font-semibold">Instructions</span>
            <a href={page} target="_blank" rel="noopener" className="hover:underline">
              New tab ↗
            </a>
            <Button size="xs" variant="ghost" onClick={() => setPage(null)}>
              Close
            </Button>
          </div>
          {/* oxlint-disable-next-line react/iframe-missing-sandbox -- the hub sandboxes /a/ pages itself */}
          <iframe
            key={page}
            title="Page beside the to-do"
            src={page}
            allow="clipboard-write"
            className="min-h-0 w-full flex-1 border-0 bg-background"
          />
        </section>
      ) : null}
    </div>
  );

  if (!planner) {
    return (
      <div className="flex h-dvh min-h-0 flex-col bg-background">
        <div className="flex shrink-0 border-b border-border px-3 py-2">{bar}</div>
        {body}
      </div>
    );
  }
  // The planner's own T3 page with the to-do in place of the conversation: its browser (the
  // to-do's links, as tabs) and terminal stay where T3 puts them.
  return (
    <ChatPeekContext value>
      <ChatWorkbenchContext value={{ bar, content: conversation ? null : body }}>
        <ChatView
          key={`${planner.environmentId}:${planner.threadId}`}
          environmentId={planner.environmentId as EnvironmentId}
          threadId={planner.threadId as ThreadId}
          routeKind="server"
          reserveTitleBarControlInset={false}
        />
      </ChatWorkbenchContext>
    </ChatPeekContext>
  );
}
