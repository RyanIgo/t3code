import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { htmlRenderFileName, type HtmlRenderReference } from "@t3tools/shared/htmlRender";
import * as Schema from "effect/Schema";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  GlobeIcon,
  LinkIcon,
  PlayIcon,
  RefreshCwIcon,
  CircleStopIcon,
  CheckIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { openUrlInPreview } from "~/browser/openFileInPreview";
import { readThreadPreviewState } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import {
  type AppAction,
  appActionPhase,
  type AppOnline,
  useAppLight,
} from "~/fleet/review/useAppOnline";
import { useOnHub } from "~/fleet/onHub";
import { FLEET_GROUP_NAMES, useFleetChat } from "~/fleet/sidebar/fleetSidebarData";
import { appActionBlock, appActionLabel } from "~/fleet/review/appLinks";
import { useMachineStatus } from "~/fleet/review/useMachineStatus";
import { useThreadMessageSender } from "~/fleet/review/useThreadMessageSender";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import {
  useQuietThreadShell,
  useThreadHistory,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { previewEnvironment } from "../../state/preview";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { makePageFeedbackHandler } from "../chat/pageFeedbackHandler";
import { ArtifactFrame } from "../chat/ArtifactFrame";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  collectReviewLinks,
  collectReviewPages,
  collectReviewPullRequests,
  reviewAppTarget,
  type ReviewPage,
  type ReviewPullRequest,
} from "./reviewItems.logic";
import { ChatPlaceCrumbs } from "~/fleet/chatPage/PlaceCrumbs";
import { useAppMessageSender, useOneChatPage } from "./reviewWindow";

const GUIDE_HEIGHT_KEY = "t3-fleet:review-guide-height";
const MIN_GUIDE = 160;
const MIN_CHAT = 260;
const LINKS_SHOWN = 8;

const PR_TONE: Record<ReviewPullRequest["state"], string> = {
  open: "border-success/40 text-success-foreground",
  draft: "border-border text-muted-foreground",
  merged: "border-primary/40 text-primary",
  closed: "border-destructive/40 text-destructive-foreground",
  unknown: "border-border text-muted-foreground",
};

function openInNewTab(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

// Opened once per chat per window, so closing the tab or browsing elsewhere sticks.
const autoOpenedApps = new Set<string>();

function sessionUrl(snapshot: { readonly navStatus: { readonly _tag: string } }): string | null {
  return "url" in snapshot.navStatus && typeof snapshot.navStatus.url === "string"
    ? snapshot.navStatus.url
    : null;
}

/**
 * Fleet fork: the Review window's guide, above the chat. It holds what to review (pages, PRs,
 * links); the app itself opens in T3's browser on the right.
 */
export function ReviewGuidePane(props: { readonly threadRef: ScopedThreadRef }) {
  const threadKey = scopedThreadKey(props.threadRef);
  const thread = useQuietThreadShell(props.threadRef);
  const turnItems = useThreadVisibleTurnItems(props.threadRef);
  const pages = collectReviewPages(turnItems);
  // Long chats load their recent history first; older pages arrive with earlier history.
  const history = useThreadHistory(props.threadRef);
  const loadEarlierHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
  const loadEarlier = () =>
    void loadEarlierHistory({
      environmentId: props.threadRef.environmentId,
      input: { threadId: props.threadRef.threadId },
    });
  const pullRequests = collectReviewPullRequests(thread?.pullRequests ?? []);
  const links = collectReviewLinks(
    turnItems.flatMap(({ item }) =>
      item.type === "assistant_message" && !item.streaming ? [item.text] : [],
    ),
    new Set(pullRequests.map((pr) => pr.url)),
  );
  const appTarget = reviewAppTarget(links, window.location.host);
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInBrowser = async (url: string) => {
    const existing = Object.values(readThreadPreviewState(props.threadRef).sessions).find(
      (session) => sessionUrl(session) === url,
    );
    if (existing) {
      useRightPanelStore.getState().openBrowser(props.threadRef, existing.tabId);
      return;
    }
    const result = await openUrlInPreview({ threadRef: props.threadRef, url, openPreview });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "Could not open the browser",
        description: "Check that this machine can reach the address, then try again.",
      });
    }
  };
  const appUrl = appTarget?.url ?? null;
  const onHub = useOnHub();
  const oneChat = useOneChatPage();
  const fleetChat = useFleetChat(props.threadRef.environmentId, props.threadRef.threadId);
  const send = useAppMessageSender(threadKey);
  const openPullRequest = (pr: ReviewPullRequest) => {
    if (!thread) return openInNewTab(pr.url);
    useRightPanelStore.getState().openPullRequest(props.threadRef, {
      projectId: thread.projectId,
      host: pr.host,
      repository: pr.repository,
      number: pr.number,
      url: pr.url,
    });
  };
  const openAppInBrowser = useEffectEvent((url: string) => void openInBrowser(url));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the app under review in the server's browser once per chat in this window
  useEffect(() => {
    if (appUrl === null || autoOpenedApps.has(threadKey)) return;
    autoOpenedApps.add(threadKey);
    openAppInBrowser(appUrl);
  }, [appUrl, threadKey]);

  // Published pages (test sheets and the like) stay closed until picked.
  const [chosen, setChosen] = useState<string | null>(null);
  const [showAllLinks, setShowAllLinks] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const page = pages.find((p) => p.id === chosen);

  const [storedHeight, setStoredHeight] = useLocalStorage(GUIDE_HEIGHT_KEY, 0, Schema.Number);
  const [dragTop, setDragTop] = useState<{ readonly top: number; readonly height: number } | null>(
    null,
  );
  const maxHeight = Math.max(MIN_GUIDE, window.innerHeight - MIN_CHAT);
  const height = Math.min(
    maxHeight,
    Math.max(MIN_GUIDE, dragTop?.height ?? (storedHeight || Math.round(window.innerHeight * 0.45))),
  );

  return (
    <section
      aria-label={oneChat ? "Chat" : "Review"}
      data-review-keep=""
      style={page ? { height } : undefined}
      className={cn(
        "relative flex min-h-0 shrink-0 flex-col border-b border-border bg-background",
        dragTop !== null && "pointer-events-none select-none",
      )}
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-border py-2 pr-32 pl-3">
        <span className="flex min-w-0 flex-1 flex-col">
          {oneChat ? (
            // Where this chat belongs, every step a link.
            <ChatPlaceCrumbs
              environmentId={props.threadRef.environmentId}
              threadId={props.threadRef.threadId}
              title={thread?.title ?? "Chat"}
            />
          ) : (
            <span className="truncate text-sm font-medium text-foreground">
              {thread?.title ?? "Chat"}
            </span>
          )}
          <span className="truncate text-2xs text-muted-foreground">
            {!onHub
              ? "Agent role unknown (not opened from the hub)"
              : fleetChat === null || fleetChat.group === "other"
                ? "No agent role"
                : [
                    fleetChat.group === "tickets"
                      ? "Ticket agent"
                      : FLEET_GROUP_NAMES[fleetChat.group],
                    fleetChat.app,
                    fleetChat.group === "tickets" ? fleetChat.label : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
          </span>
        </span>
        {/* Leave Review sits beside the Chat | Items switch, shown in both views. */}
      </header>
      <AppBar
        url={appUrl}
        environmentId={props.threadRef.environmentId}
        onOpen={() => appUrl && void openInBrowser(appUrl)}
        onAsk={send}
        trailing={
          pullRequests.length + links.length + pages.length > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={showLinks}
              onClick={() => {
                if (showLinks) setChosen(null);
                setShowLinks(!showLinks);
              }}
            >
              {[
                pullRequests.length > 0 ? `PRs ${pullRequests.length}` : null,
                links.length + pages.length > 0 ? `Links ${links.length + pages.length}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              {showLinks ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
            </Button>
          ) : null
        }
      />
      {showLinks || page ? (
        <>
          {showLinks ? (
            <nav
              aria-label="Things to review"
              className="flex max-h-64 shrink-0 flex-col gap-1.5 overflow-y-auto border-b border-border px-3 py-2"
            >
              {pullRequests.length > 0 ? (
                <ItemRow
                  icon={<PullRequestGlyph.pullRequest aria-hidden className="size-3.5" />}
                  label="PRs"
                >
                  {pullRequests.map((pr) => (
                    <span
                      key={pr.url}
                      className={cn(
                        "inline-flex max-w-72 items-center rounded-md border text-xs",
                        PR_TONE[pr.state],
                      )}
                    >
                      <button
                        type="button"
                        aria-label={`Open ${pr.label} in T3's pull request view`}
                        onClick={() => openPullRequest(pr)}
                        className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-l-md px-1.5 py-0.5 hover:bg-accent"
                      >
                        <span className="truncate">{pr.label}</span>
                        <span className="shrink-0 text-2xs text-muted-foreground">{pr.state}</span>
                      </button>
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open on GitHub"
                        className="rounded-r-md border-l border-inherit px-1 py-1 text-muted-foreground hover:bg-accent"
                      >
                        <ExternalLinkIcon aria-hidden className="size-3" />
                      </a>
                    </span>
                  ))}
                </ItemRow>
              ) : null}
              <ItemRow icon={<FileCode2Icon aria-hidden className="size-3.5" />} label="Sheets">
                {pages.length === 0 && !history.hasMoreHistory ? (
                  <span className="text-xs text-muted-foreground">None yet</span>
                ) : (
                  pages.map((p, index) => (
                    <Chip
                      key={p.id}
                      active={page?.id === p.id}
                      onClick={() => setChosen(page?.id === p.id ? null : p.id)}
                    >
                      {p.title}
                      {index === 0 ? (
                        <span className="text-2xs text-muted-foreground">latest</span>
                      ) : null}
                    </Chip>
                  ))
                )}
                {history.hasMoreHistory ? (
                  <button
                    type="button"
                    disabled={history.loading}
                    onClick={loadEarlier}
                    className="inline-flex cursor-pointer items-center rounded-md px-1.5 py-0.5 text-xs text-primary outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-60"
                  >
                    {history.loading ? "Loading…" : "Load earlier"}
                  </button>
                ) : null}
              </ItemRow>
              {links.length > 0 ? (
                <ItemRow icon={<LinkIcon aria-hidden className="size-3.5" />} label="Links">
                  {(showAllLinks ? links : links.slice(0, LINKS_SHOWN)).map((l) => (
                    <Chip
                      key={l.url}
                      active={false}
                      onClick={() =>
                        l.embeddable ? void openInBrowser(l.url) : openInNewTab(l.url)
                      }
                    >
                      {l.tailscale ? <GlobeIcon aria-hidden className="size-3 shrink-0" /> : null}
                      {l.label}
                      {l.embeddable ? null : (
                        <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
                      )}
                    </Chip>
                  ))}
                  {links.length > LINKS_SHOWN ? (
                    <button
                      type="button"
                      onClick={() => setShowAllLinks((all) => !all)}
                      className="inline-flex cursor-pointer items-center rounded-md px-1.5 py-0.5 text-xs text-primary outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      {showAllLinks ? "Fewer" : `${links.length - LINKS_SHOWN} more`}
                    </button>
                  ) : null}
                </ItemRow>
              ) : null}
            </nav>
          ) : null}
          {page ? (
            <div className="relative min-h-0 flex-1">
              <ReviewPageView
                key={page.id}
                environmentId={props.threadRef.environmentId}
                threadRef={props.threadRef}
                page={page}
              />
            </div>
          ) : null}
          {page ? (
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize the review guide"
              tabIndex={0}
              className="absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize outline-hidden hover:bg-primary/30 focus-visible:bg-primary/50"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setDragTop({ top: event.clientY - height, height });
              }}
              onPointerMove={(event) => {
                if (dragTop !== null)
                  setDragTop({ ...dragTop, height: event.clientY - dragTop.top });
              }}
              onPointerUp={() => {
                if (dragTop !== null) setStoredHeight(Math.round(height));
                setDragTop(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") setStoredHeight(Math.max(MIN_GUIDE, height - 40));
                if (event.key === "ArrowDown") setStoredHeight(Math.min(maxHeight, height + 40));
              }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const ONLINE_TEXT: Record<AppOnline, string> = {
  checking: "Checking…",
  online: "Online",
  offline: "Offline",
  unknown: "Status unknown",
};

const ONLINE_DOT: Record<AppOnline, string> = {
  checking: "bg-muted-foreground/40",
  online: "bg-success",
  offline: "bg-destructive",
  unknown: "bg-muted-foreground/40",
};

/**
 * Fleet fork: the app under review for a chat (the first app link its agent posted), a way to
 * open it in T3's browser on the right, and a sender that asks the chat's agent to start or stop
 * it. Used by the Work Items view, which replaces the guide while the chat is folded away.
 */
export function useReviewApp(threadRef: ScopedThreadRef): {
  readonly url: string | null;
  readonly open: () => void;
  readonly ask: ((text: string) => Promise<void>) | undefined;
} {
  const turnItems = useThreadVisibleTurnItems(threadRef);
  const thread = useQuietThreadShell(threadRef);
  const pullRequests = collectReviewPullRequests(thread?.pullRequests ?? []);
  const links = collectReviewLinks(
    turnItems.flatMap(({ item }) =>
      item.type === "assistant_message" && !item.streaming ? [item.text] : [],
    ),
    new Set(pullRequests.map((pr) => pr.url)),
  );
  const url = reviewAppTarget(links, window.location.host)?.url ?? null;
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const ask = useThreadMessageSender(threadRef);
  const open = () => {
    if (url === null) return;
    const existing = Object.values(readThreadPreviewState(threadRef).sessions).find(
      (session) => sessionUrl(session) === url,
    );
    if (existing) {
      useRightPanelStore.getState().openBrowser(threadRef, existing.tabId);
      return;
    }
    void openUrlInPreview({ threadRef, url, openPreview }).then((result) => {
      if (result._tag === "Failure")
        toastManager.add({
          type: "error",
          title: "Could not open the browser",
          description: "Check that this machine can reach the address, then try again.",
        });
    });
  };
  return { url, open, ask };
}

const START_ASK =
  "Start the app for review on this machine (t3-app-review) and post its localhost address, e.g. http://localhost:<port>/<page>: it opens in my side browser, which runs on your machine. No Tailscale address unless I ask to share it. If you can't start it (no start command for this project, or anything else), say why in one line.";
const STOP_ASK = "Stop the app server you started for review, then confirm it is down.";

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/**
 * The app under review: whether it answers, a way to open it, and start/stop through the agent.
 * Start and Stop are messages to the chat's agent, so the bar shows the request under way (with
 * a timer, checking every few seconds) until the light shows it done, or says to look at the chat.
 */
export function AppBar(props: {
  readonly url: string | null;
  readonly onOpen: () => void;
  readonly onAsk: ((text: string) => Promise<void>) | undefined;
  readonly trailing: ReactNode;
  /** Whether the chat's agent is working now, when known: an idle agent ends the wait sooner. */
  readonly agentWorking?: boolean;
  /** The chat's machine: a localhost app's light comes from the ports listening there. */
  readonly environmentId?: EnvironmentId;
}) {
  const [action, setAction] = useState<AppAction | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { state, recheck } = useAppLight(props.url, props.environmentId ?? null, {
    fast: action !== null,
  });
  const status = useMachineStatus(props.environmentId ?? null);
  const block =
    props.environmentId === undefined
      ? null
      : appActionBlock({ ...status, canSend: props.onAsk !== undefined });
  const phase = action ? appActionPhase(action, state, now, { working: props.agentWorking }) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-second clock for the request's timer
  useEffect(() => {
    if (action === null || phase !== "waiting") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [action, phase]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the light reached the asked-for state: show it for a few seconds, then clear
  useEffect(() => {
    if (phase !== "done") return;
    const timer = window.setTimeout(() => setAction(null), 5000);
    return () => window.clearTimeout(timer);
  }, [phase]);
  const ask = (kind: AppAction["kind"]) => {
    if (!props.onAsk) return;
    const started = Date.now();
    setAction({ kind, at: started });
    setNow(started);
    void props.onAsk(kind === "start" ? START_ASK : STOP_ASK).then(recheck, (error: unknown) => {
      setAction(null);
      toastManager.add({
        type: "error",
        title:
          kind === "start"
            ? "Couldn't ask the agent to start the app"
            : "Couldn't ask the agent to stop the app",
        description: error instanceof Error ? error.message : undefined,
      });
    });
  };
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-border px-3 py-1.5">
      <span className="flex w-14 shrink-0 items-center gap-1 text-2xs text-muted-foreground uppercase">
        <GlobeIcon aria-hidden className="size-3.5" />
        App
      </span>
      {props.url === null ? (
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          No app address yet
        </span>
      ) : (
        <>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">
            <span aria-hidden className={cn("size-2 rounded-full", ONLINE_DOT[state])} />
            {ONLINE_TEXT[state]}
          </span>
          <button
            type="button"
            onClick={props.onOpen}
            className="min-w-0 flex-1 cursor-pointer truncate text-left text-xs text-primary hover:underline"
          >
            {new URL(props.url).host}
          </button>
          <Button size="icon-xs" variant="ghost" aria-label="Check again" onClick={recheck}>
            <RefreshCwIcon aria-hidden />
          </Button>
        </>
      )}
      {action !== null && phase === "waiting" ? (
        <span
          role="status"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs text-warning"
        >
          <Spinner className="size-3" />
          {appActionLabel(action.kind, "waiting")}
          <span className="tabular-nums opacity-80">{clock(now - action.at)}</span>
        </span>
      ) : action !== null && phase === "stalled" ? (
        <span
          role="status"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-xs text-destructive"
        >
          <TriangleAlertIcon className="size-3.5" />
          {appActionLabel(action.kind, "stalled")}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setAction(null)}
            className="cursor-pointer rounded p-0.5 hover:bg-destructive/10"
          >
            <XIcon className="size-3" />
          </button>
        </span>
      ) : action !== null && phase === "done" ? (
        <span
          role="status"
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success/10 px-2 py-0.5 text-xs text-success"
        >
          <CheckIcon className="size-3.5" />
          {appActionLabel(action.kind, "done")}
        </span>
      ) : block !== null ? (
        <span role="status" className="shrink-0 text-xs text-destructive">
          {block}
        </span>
      ) : null}
      {action !== null && phase === "waiting" ? null : state === "online" ? (
        <Button
          size="xs"
          variant="outline"
          disabled={!props.onAsk || block !== null}
          onClick={() => ask("stop")}
        >
          <CircleStopIcon aria-hidden />
          Stop
        </Button>
      ) : (
        <Button
          size="xs"
          variant="outline"
          disabled={!props.onAsk || block !== null}
          onClick={() => ask("start")}
        >
          <PlayIcon aria-hidden />
          Start
        </Button>
      )}
      {props.trailing}
    </div>
  );
}

function ItemRow(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span className="flex w-14 shrink-0 items-center gap-1 pt-0.5 text-2xs text-muted-foreground uppercase">
        {props.icon}
        {props.label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1">{props.children}</div>
    </div>
  );
}

function Chip(props: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onClick}
      className={cn(
        "inline-flex max-w-64 cursor-pointer items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-xs outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        props.active
          ? "border-primary bg-primary text-primary-foreground [&_span]:text-primary-foreground/80"
          : "border-border text-foreground hover:bg-accent",
      )}
    >
      {props.children}
    </button>
  );
}

function ReviewPageView(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly page: ReviewPage;
}) {
  const send = useAppMessageSender(scopedThreadKey(props.threadRef));
  if (props.page.artifact) {
    return (
      <div className="flex size-full flex-col">
        <ArtifactFrame
          artifact={props.page.artifact}
          threadRef={props.threadRef}
          onSendMessage={send}
          fill
        />
      </div>
    );
  }
  return (
    <ReviewRenderView
      environmentId={props.environmentId}
      threadRef={props.threadRef}
      htmlRender={props.page.htmlRender}
      send={send}
    />
  );
}

function ReviewRenderView(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly htmlRender: HtmlRenderReference;
  readonly send: ((text: string) => Promise<void>) | undefined;
}) {
  const { attachmentId, title } = props.htmlRender;
  const send = props.send;
  const onPageFeedback = makePageFeedbackHandler({
    threadRef: props.threadRef,
    pageTitle: title,
    onSendMessage: send,
  });
  // The frame keeps the first URL it loads, so later mints do not reload the page.
  const [src, setSrc] = useState<string | null>(null);
  const assetUrl = useLongLivedAssetUrl(src === null ? props.environmentId : null, {
    _tag: "attachment",
    attachmentId,
    fileName: htmlRenderFileName(title),
    mimeType: "text/html",
    disposition: "inline",
  });
  if (src === null && assetUrl._tag === "Success") setSrc(assetUrl.url);
  if (src === null) {
    return (
      <p className="flex size-full items-center justify-center text-xs text-muted-foreground">
        {assetUrl._tag === "Failure" ? `Unable to load ${title}` : `Loading ${title}…`}
      </p>
    );
  }
  return (
    <HtmlRenderDocument
      src={src}
      title={title}
      threadRef={props.threadRef}
      className="block size-full"
      onPageFeedback={onPageFeedback}
    />
  );
}
