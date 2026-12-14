import type { ScopedThreadRef } from "@t3tools/contracts";
import { useLocation, useRouter } from "@tanstack/react-router";
import {
  BoldIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowRightIcon,
  CameraIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  CodeIcon,
  CopyIcon,
  EllipsisIcon,
  FlagIcon,
  ExternalLinkIcon,
  EyeIcon,
  LinkIcon,
  ListIcon,
  MicIcon,
  PencilIcon,
  PenToolIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  TriangleAlertIcon,
  Undo2Icon,
  UndoIcon,
  XIcon,
} from "lucide-react";
import {
  createContext,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { AppBar, useReviewApp } from "../../components/review/ReviewGuidePane";
import { linkClick } from "../fleetLinks";
import { type ReviewView, useIsReview } from "../../components/review/reviewWindow";
import { ChatPlaceLine } from "../chatPage/PlaceCrumbs";
import {
  itemVisitOf,
  type ItemPickState,
  missingLinked,
  parseVisitId,
  selectedFor,
  shownItem,
  visitId,
} from "./itemPick";
import { ChatPopup } from "../chatPopup/ChatPopup";
import { ChatRoleLine } from "../chatRole/ChatRoleSelect";
import { NeedsAlert } from "../needs/NeedsColumn";
import { ReviewViewSwitch } from "../review/ReviewViewSwitch";
import { pendingMarkup, setMarkupTarget } from "../markup/markupImage";
import { uploadPicture } from "../markup/markupOutput";
import { FLAG_STAGES, type FlagStage, RELEASE_FLAGS, useReleaseFlag } from "../releaseFlags";
import {
  FLEET_GROUP_NAMES,
  retryHubSidebar,
  useFleetChat,
  useHubSidebarStatus,
} from "../sidebar/fleetSidebarData";
import { useOnHub } from "../onHub";
import { HubLoadState } from "./HubLoadState";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Kbd } from "~/components/ui/kbd";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn, isMacPlatform } from "~/lib/utils";
import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";

import { ActivityList } from "./ActivityList";
import { itemActivityRows, type ActivityRow } from "./activity";
import { CreateItemForm } from "./CreateItemForm";
import { ForYouBox } from "./ForYouBox";
import { ItemsBrowserPane } from "./ItemsBrowserPane";
import { Linked, RichText } from "./LinkedText";
import { AgentDot, ItemClosePopover, ItemStatusPopover, sendItemStatus } from "./ItemStatusPicker";
import { ChatArchiveDelete, ItemDeletePopover } from "./DeleteControls";
import { type DeployAnyway, DEPLOYS_ID, DeploysRow, DeploysView } from "./DeploysView";
import { AgentAsksRow, AgentAsksView } from "./AgentAsksView";
import { MarkupPrompt } from "./MarkupPrompt";
import { useDictation } from "./dictation";
import { markUpBrowser, picturesFrom, screenshotBrowser, takePendingMarkup } from "./pictures";
import {
  auditLine,
  cleanUrl,
  flagKey,
  FOLDED_GROUPS,
  groupItems,
  MUTED_GROUPS,
  nothingForYou,
  imageUrl,
  ITEM_STEPS,
  ITEM_TYPES,
  type ItemComment,
  nextFallback,
  type ItemType,
  type BlockKind,
  itemTrack,
  newAgentReplies,
  splitHistory,
  openWork,
  pickupLabel,
  REPLY_TYPES,
  type ReplyType,
  stalledMinutes,
  testOutcomes,
  timeAgo,
  type WorkItem,
  type WorkMode,
  AGENT_ASKS_ID,
} from "./workItems";
import { changeWorkItems, freshWorkItems, retryWorkItems, useWorkItems } from "./workItemsStore";
import { useItemsNotifier } from "./useItemsNotifier";
import { useRepoHref } from "../useRepoLinks";
import { settle } from "../settle";
import { Tip } from "../TipButton";

const TYPE_STYLE: Record<ItemType, { readonly tag: string; readonly edge: string }> = {
  bug: { tag: "bg-orange-600/10 text-orange-600", edge: "border-t-orange-600" },
  fix: { tag: "bg-fuchsia-600/10 text-fuchsia-600", edge: "border-t-fuchsia-600" },
  feature: { tag: "bg-info/10 text-info", edge: "border-t-info" },
};

/** Hover text on a control (the project's tooltip, so it matches the rest of T3). */
function TypeTag(props: { readonly type: ItemType }) {
  return (
    <span
      className={cn("rounded-full px-2 py-px text-2xs font-semibold", TYPE_STYLE[props.type].tag)}
    >
      {ITEM_TYPES.find((entry) => entry.id === props.type)?.label}
    </span>
  );
}

/** Opens a link in this chat's browser on the right (handled by usePageLinks). */
function openInBrowser(url: string): void {
  window.postMessage({ type: "t3-fleet:open-link", url }, window.location.origin);
}

/** The release flag for the slim item card and its one typed reply box. */
const SLIM_CARD_FLAG = "556eea0c1182";

/** Where this view opens a link beside the item: the chat's browser, or the hub home's own pane. */
const OpenLinkContext = createContext<(url: string) => void>(openInBrowser);

/**
 * A plain click on a web link inside an item opens it in the browser beside the item, not a new
 * tab; Ctrl/Cmd/middle-click still opens a tab. Used on the card, so markdown notes are covered.
 */
function openLinksBeside(event: ReactMouseEvent<HTMLElement>, open: (url: string) => void): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = (event.target as HTMLElement).closest("a[href]");
  const href = anchor?.getAttribute("href") ?? "";
  if (!/^https?:\/\//i.test(href)) return;
  event.preventDefault();
  open(href);
}

/** The browser's starting width in the Items view: everything but the list and one card. */
export function itemsBrowserWidth(): number {
  return typeof window === "undefined" ? 900 : Math.max(540, window.innerWidth - 640);
}

const fail = (error: unknown) =>
  toastManager.add({
    type: "error",
    title: error instanceof Error ? error.message : "That didn't save",
  });

/**
 * Fleet fork: Work Items for this chat in the Review tab. A header keeps the chat's name and
 * status (the chat itself starts folded away), then a narrow list of items and the selected item
 * as one card, so the browser on the right gets the room. Alt+N creates an item.
 */
export function WorkItemsPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly working: boolean;
  /** The item to open first (the desktop home's Ready to test, #14); else the address's ?item=. */
  readonly item?: number | null;
  /** No machine has this chat (#61): hub-only, nothing goes to the chat or its app. */
  readonly offline?: boolean;
  /**
   * The hub home shows Work Items without its chat (#63), so links open in a pane of its own
   * beside the item instead of the chat's browser.
   */
  readonly linksBeside?: boolean;
  /**
   * only the item (its banner and card), for the repo's Work Items page, which draws the
   * list and the preview itself. Links open through `onOpenLink`.
   */
  readonly bare?: boolean;
  /** where a link from the item opens (the repo Work Items page's preview). */
  readonly onOpenLink?: (url: string) => void;
  /**
   * The one Work Items page: the list stands full height on the left, the chat's bar and
   * the item to its right; `listOnly` while the middle column shows the chat.
   */
  readonly onePage?: boolean;
  readonly listOnly?: boolean;
  /** the window is too narrow for the list beside the middle's minimum: it folds away. */
  readonly listFolded?: boolean;
  /** an item, Create, Deploys or Agent asks was picked in the list. */
  readonly onPicked?: () => void;
  /** under the list (the repo's other chats' items). */
  readonly listFooter?: ReactNode;
  /** above the list, given the item open in the card (Next to test). */
  readonly renderListTop?: (open: number | null) => ReactNode;
  /** the one page's view and how its switch flips it. */
  readonly view?: ReviewView;
  readonly onView?: (view: ReviewView) => void;
}) {
  const onHub = useOnHub();
  const sidebarStatus = useHubSidebarStatus();
  if (onHub) return <WorkItemsOnHub {...props} />;
  // #94: the hub's sidebar read failed (not "not on a hub"): say so, never a blank panel.
  if (sidebarStatus.error !== null)
    return (
      <div
        data-work-items=""
        className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-2 border-l bg-muted/40 p-6 text-center"
      >
        <p className="text-sm text-muted-foreground">
          Can't reach the hub ({sidebarStatus.error}). Work Items show again when it answers.
        </p>
        <Button size="sm" variant="outline" onClick={() => void retryHubSidebar()}>
          <RefreshCwIcon /> Retry
        </Button>
      </div>
    );
  return null;
}

function WorkItemsOnHub(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly working: boolean;
  readonly item?: number | null;
  readonly offline?: boolean;
  readonly linksBeside?: boolean;
  readonly bare?: boolean;
  /** leave out the "machine isn't connected" banner (the repo's tidied Work Items page). */
  readonly quietOffline?: boolean;
  readonly onOpenLink?: (url: string) => void;
  readonly onePage?: boolean;
  readonly listOnly?: boolean;
  readonly listFolded?: boolean;
  readonly onPicked?: () => void;
  readonly listFooter?: ReactNode;
  readonly renderListTop?: (open: number | null) => ReactNode;
  readonly view?: ReviewView;
  readonly onView?: (view: ReviewView) => void;
}) {
  const threadId = props.threadRef.threadId;
  const onePage = props.onePage === true;
  const listOnly = onePage && props.listOnly === true;
  const picked = () => props.onPicked?.();
  const pickedByKey = useEffectEvent(picked);
  const bare = props.bare === true;
  const offline = props.offline === true;
  const [paneUrl, setPaneUrl] = useState<string | null>(null);
  const openLink = props.onOpenLink ?? (props.linksBeside ? setPaneUrl : openInBrowser);
  const { items, loaded, app, meta, error, lastOkAt } = useWorkItems(threadId);
  const notifier = useItemsNotifier(props.threadRef, items, meta, offline);
  // The address says what to open (?item=N, item 0 = Agent asks; ?panel=deploys|create), read
  // live, so a link opened again re-opens its item even after another one was picked.
  const addressVisit = useLocation({
    select: (location) =>
      visitId(itemVisitOf(location.searchStr, location.state.__TSR_key ?? location.href)),
  });
  const visit =
    props.item == null
      ? parseVisitId(addressVisit)
      : { item: props.item, panel: null, key: "prop" };
  const [pick, setPick] = useState<ItemPickState | null>(null);
  const selected = selectedFor(pick, visit);
  const setSelected = (id: string | null) => setPick({ visit: visitId(visit), id });
  const linked = visit.item;
  const [creating, setCreating] = useState(() => visit.panel === "create");
  const groups = groupItems(items);
  // The one chat page: where the chat belongs, on its own line above the bar.
  const placeLine = useIsReview();
  const active = shownItem({ items, loaded, selected, linked });
  const missing = missingLinked({ items, loaded, selected, linked });
  // Where "next" goes: the next item that needs Rigo, else the next open item in the list.
  const others = groups
    .filter((group) => !FOLDED_GROUPS.has(group.id) && !MUTED_GROUPS.has(group.id))
    .flatMap((group) => group.items)
    .filter((item) => item.id !== active?.id && item.status !== "done");
  const next = others.find((item) => item.summary.needsYou) ?? others[0] ?? null;
  const goNext = () => setSelected(next?.id ?? null);
  const [now, setNow] = useState(() => new Date());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a minute clock for "last deploy 5 min ago"
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const requestDeploy = async (urgency: "wait" | "now", anyway?: DeployAnyway, batch?: string) => {
    try {
      const { message } = await changeWorkItems(threadId, {
        op: "deploy-request",
        urgency,
        // the batch the press is for, so it can't land on an older approved one.
        ...(batch ? { batch } : {}),
        ...(anyway
          ? {
              anyway: {
                batch: anyway.batch,
                reason: anyway.reason || null,
                carry: anyway.carry,
              },
            }
          : {}),
      });
      // The hub tells the agent when the chat's machine collects wakes; otherwise this window does.
      if (message !== null && !meta.hubWakes && notifier.canSend) {
        await notifier.ask(message);
        const fresh = await freshWorkItems(threadId);
        await changeWorkItems(threadId, { op: "told", version: fresh.meta.humanVersion });
      }
    } catch (error) {
      // Refused: re-read first, so the view shows the batch that's waiting now (or none).
      await freshWorkItems(threadId).catch(() => undefined);
      fail(error);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Alt+N opens Create wherever focus is in this window
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyN") {
        event.preventDefault();
        setCreating(true);
        pickedByKey();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <OpenLinkContext value={openLink}>
      <div
        data-work-items=""
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col border-l bg-muted/40",
          // The one page: the list full height on the left; up to three bars, then the item, beside it.
          onePage && "grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_auto_auto_minmax(0,1fr)]",
          listOnly && "order-first flex-none grid-cols-[auto]",
        )}
      >
        {placeLine && !bare && !listOnly ? (
          <ChatPlaceLine
            environmentId={props.threadRef.environmentId}
            threadId={props.threadRef.threadId}
            title={props.title}
            // The one page keeps the same line over the item and the chat.
            item={active && !onePage ? { number: active.number, title: active.title } : null}
          />
        ) : null}
        {bare || listOnly ? null : (
          <ChatHeader
            threadRef={props.threadRef}
            title={props.title}
            working={props.working}
            app={app}
            now={now}
            offline={offline}
            named={placeLine}
            {...(props.view ? { view: props.view } : {})}
            {...(props.onView ? { onView: props.onView } : {})}
          />
        )}
        {listOnly || (offline && props.quietOffline === true) ? null : offline ? (
          <p className="shrink-0 border-b bg-warning/10 px-3 py-1.5 text-xs text-muted-foreground">
            {OFFLINE_REASON}: the chat, sending to its agent and the app are off. Items, notes,
            status and Pass/Fail still work.
          </p>
        ) : bare ? null : (
          <ItemsAppBar
            threadRef={props.threadRef}
            itemLink={active?.link ?? null}
            agentWorking={props.working}
            linksBeside={props.linksBeside === true}
          />
        )}
        <div className={cn("flex min-h-0 flex-1", onePage && "contents")}>
          <div
            className={cn(
              "flex w-56 shrink-0 flex-col border-r bg-background",
              bare && "hidden",
              onePage && "col-start-1 row-span-full min-h-0",
              onePage && props.listFolded === true && "hidden",
            )}
          >
            <div className="flex h-10 shrink-0 items-center justify-between gap-1 px-2">
              <span className="flex-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Work Items
              </span>
              <Tip tip="Create a work item (Alt+N)">
                <Button
                  size="xs"
                  onClick={() => {
                    setCreating(true);
                    picked();
                  }}
                  aria-label="Create a work item (Alt+N)"
                >
                  <PlusIcon /> Create
                </Button>
              </Tip>
            </div>
            <ModeSwitch
              saved={notifier.saved}
              pickup={pickupLabel(notifier.pickupAt, notifier.now)}
              canSend={notifier.canSend}
              onSendAll={() => notifier.handOver().catch((error: unknown) => void fail(error))}
              mode={meta.mode}
              onChange={(mode) =>
                void changeWorkItems(threadId, { op: "mode", mode }).catch((error: unknown) =>
                  toastManager.add({
                    type: "error",
                    title: "Couldn't switch how the agent works",
                    description: error instanceof Error ? error.message : String(error),
                  }),
                )
              }
            />
            {props.renderListTop?.(
              creating || selected === DEPLOYS_ID || selected === AGENT_ASKS_ID
                ? null
                : (active?.number ?? null),
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              <HubLoadState
                className="px-1 py-2 text-xs"
                status={{ loaded, error, lastOkAt }}
                onRetry={() => void retryWorkItems(threadId)}
              />
              {loaded ? (
                <DeploysRow
                  deploys={meta.deploys}
                  batches={meta.batches}
                  items={items}
                  now={now}
                  active={!creating && selected === DEPLOYS_ID}
                  onSelect={() => {
                    setCreating(false);
                    setSelected(DEPLOYS_ID);
                    picked();
                  }}
                />
              ) : null}
              {loaded ? (
                <AgentAsksRow
                  asks={meta.asks}
                  active={!creating && selected === AGENT_ASKS_ID}
                  onSelect={() => {
                    setCreating(false);
                    setSelected(AGENT_ASKS_ID);
                    picked();
                  }}
                />
              ) : null}
              {loaded && nothingForYou(items) ? (
                <p className="mt-2 px-1 text-sm text-muted-foreground">{nothingForYou(items)}</p>
              ) : null}
              {loaded && items.length === 0 ? (
                <p className="px-1 py-4 text-sm text-muted-foreground">
                  No items yet. Create one (Alt+N); a screenshot can start it.
                </p>
              ) : null}
              <ItemGroups
                items={items}
                threadId={props.threadRef.threadId}
                now={now}
                activeId={creating ? null : (active?.id ?? null)}
                working={props.working}
                onSelect={(id) => {
                  setCreating(false);
                  setSelected(id);
                  picked();
                }}
              />
              {props.listFooter}
            </div>
          </div>
          <div
            className={cn(
              "flex min-h-0 min-w-72 flex-1 p-2.5",
              onePage && "col-start-2 row-start-4",
              listOnly && "hidden",
            )}
          >
            {creating ? (
              <CreateItemForm
                threadRef={props.threadRef}
                onClose={() => setCreating(false)}
                onCreated={(id) => setSelected(id)}
              />
            ) : selected === AGENT_ASKS_ID ? (
              <AgentAsksView
                asks={meta.asks}
                onAnswer={(question, answer) =>
                  changeWorkItems(threadId, {
                    op: "answer",
                    item: AGENT_ASKS_ID,
                    question,
                    answer,
                  }).then(
                    () => undefined,
                    (error: unknown) => void fail(error),
                  )
                }
              />
            ) : selected === DEPLOYS_ID ? (
              <DeploysView
                deploys={meta.deploys}
                batches={meta.batches}
                gate={meta.deployGate}
                onDecide={(batch, decision) =>
                  changeWorkItems(threadId, { op: `release-${decision}`, batch }).then(
                    () => undefined,
                    (error: unknown) => void fail(error),
                  )
                }
                onOverride={(reason) =>
                  changeWorkItems(threadId, { op: "release-override", reason }).then(
                    () => undefined,
                    (error: unknown) => void fail(error),
                  )
                }
                items={items}
                now={now}
                onRequest={requestDeploy}
                onCancel={() =>
                  changeWorkItems(threadId, { op: "deploy-cancel" }).then(
                    () => undefined,
                    (error: unknown) => void fail(error),
                  )
                }
                onOpenItem={(id) => setSelected(id)}
              />
            ) : active ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
                <ItemBanner
                  item={active}
                  mode={meta.mode}
                  laterTime={meta.laterTime}
                  pickup={pickupLabel(notifier.pickupAt, notifier.now)}
                  canSend={notifier.canSend}
                  onAskStatus={() =>
                    notifier.ask(
                      `Status check on Work Item #${active.number} ${active.title}: there's been no check-in for a while. Post where it stands with \`items progress\`, or raise what's blocking it with \`items block\`.`,
                    )
                  }
                  onSendNow={() =>
                    notifier.handOver(active.id).catch((error: unknown) => void fail(error))
                  }
                  onHandBack={() =>
                    changeWorkItems(threadId, { op: "handback", item: active.id }).then(
                      goNext,
                      (error: unknown) => void fail(error),
                    )
                  }
                  onSetTime={(time) =>
                    void changeWorkItems(threadId, {
                      op: "later",
                      time,
                      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    }).catch(fail)
                  }
                />
                <ItemCard
                  key={active.id}
                  threadRef={props.threadRef}
                  item={active}
                  activity={itemActivityRows(meta, active.number)}
                  helperTitle={
                    active.helper ? (meta.activityChats[active.helper.thread]?.title ?? null) : null
                  }
                  onKeep={() => setSelected(active.id)}
                  mode={meta.mode}
                  next={next}
                  onNext={goNext}
                  onDeleted={() => setSelected(next?.id ?? null)}
                />
              </div>
            ) : (
              <div className="m-auto max-w-sm text-center text-sm text-muted-foreground">
                {missing !== null
                  ? `Work Item #${missing} isn't in this chat's list on this hub. It may belong to another chat, or have been removed. Pick an item, or create one.`
                  : loaded || linked === null
                    ? "Pick an item, or create one."
                    : `Opening #${linked}…`}
              </div>
            )}
          </div>
          {paneUrl !== null && !bare ? (
            <ItemsBrowserPane
              threadRef={props.threadRef}
              url={paneUrl}
              onClose={() => setPaneUrl(null)}
            />
          ) : null}
        </div>
      </div>
    </OpenLinkContext>
  );
}

const OFFLINE_REASON = "This chat's machine isn't connected";

/**
 * The one Work Items page's bars over the chat: the same place line, chat bar (with the Chat |
 * Work Items switch) and app bar the item shows, so flipping the middle column moves nothing.
 */
export function OnePageBars(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly working: boolean;
  readonly view: ReviewView;
  readonly onView: (view: ReviewView) => void;
}) {
  const { app } = useWorkItems(props.threadRef.threadId);
  const [now] = useState(() => new Date());
  return (
    <>
      <ChatPlaceLine
        environmentId={props.threadRef.environmentId}
        threadId={props.threadRef.threadId}
        title={props.title}
      />
      <ChatHeader
        threadRef={props.threadRef}
        title={props.title}
        working={props.working}
        app={app}
        now={now}
        offline={false}
        named
        view={props.view}
        onView={props.onView}
      />
      <ItemsAppBar
        threadRef={props.threadRef}
        itemLink={null}
        agentWorking={props.working}
        linksBeside={false}
      />
    </>
  );
}

/** The chat's name and state, the chat in a pop-up (#57), and its repo page in the browser. */
function ChatHeader(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly working: boolean;
  readonly app: string | null;
  readonly now: Date;
  readonly offline: boolean;
  /** The one chat page names the chat in its breadcrumb line above this bar. */
  readonly named: boolean;
  readonly view?: ReviewView;
  readonly onView?: (view: ReviewView) => void;
}) {
  const repoLinks = useRepoHref();
  // The repo page opens in place at /repos/<name>; the chat pop-up is a labelled Quick look.
  const router = useRouter();
  const [chatOpen, setChatOpen] = useState(false);
  const chat = useFleetChat(props.threadRef.environmentId, props.threadRef.threadId);
  const state = props.offline
    ? { text: OFFLINE_REASON, dot: "bg-muted-foreground/50" }
    : props.working
      ? { text: "Working", dot: "bg-blue-500" }
      : chat?.waitingFor
        ? { text: `Waiting on you: ${chat.waitingFor}`, dot: "bg-warning" }
        : { text: "Idle", dot: "bg-muted-foreground/50" };
  const role = chat ? FLEET_GROUP_NAMES[chat.group] : null;
  const app = chat?.app ?? props.app;
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b bg-background px-2">
      <Button
        size="xs"
        variant="outline"
        disabled={props.offline}
        onClick={() => setChatOpen(true)}
      >
        <EyeIcon /> Quick look
      </Button>
      <ChatPopup
        chat={
          chatOpen
            ? {
                threadId: props.threadRef.threadId,
                environmentId: props.threadRef.environmentId,
                title: props.title || "This chat",
              }
            : null
        }
        onClose={() => setChatOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        {props.named ? null : (
          <span className="truncate text-sm font-semibold">{props.title || "This chat"}</span>
        )}
        <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <span className={cn("size-1.5 shrink-0 rounded-full", state.dot)} />
          <span className="truncate">
            {state.text}
            {app ? ` · ${app}` : ""}
            {role && !app ? ` · ${role}` : ""}
          </span>
          {/* #16: this chat's role on its repo, changeable here. */}
          {app ? (
            <ChatRoleLine
              app={app}
              threadId={props.threadRef.threadId}
              className="shrink"
              selectClassName="h-5"
            />
          ) : null}
          {/* #29: archive or delete this chat, beside its role. */}
          {props.offline ? null : (
            <ChatArchiveDelete threadRef={props.threadRef} title={props.title || "This chat"} />
          )}
        </span>
      </div>
      {/* #38: Needs you as one alert that opens a pop-up, not a column on the left. */}
      <NeedsAlert now={props.now} />
      <ReviewViewSwitch
        {...(props.view ? { view: props.view } : {})}
        {...(props.onView ? { onView: props.onView } : {})}
      />
      {app ? (
        <Button
          size="xs"
          variant="outline"
          render={<a href={repoLinks.href(app)} />}
          onClick={linkClick(() => router.history.push(repoLinks.href(app)))}
        >
          <ArrowRightIcon /> Repo page
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The app under review, as in the guide above the chat: Online / Offline light, open it beside,
 * and Start / Stop (asks this chat's agent). Shown here because Items can fold the chat away.
 */
function ItemsAppBar(props: {
  readonly threadRef: ScopedThreadRef;
  /** The selected item's link: the app to show when the agent hasn't posted one. */
  readonly itemLink: string | null;
  readonly agentWorking: boolean;
  readonly linksBeside: boolean;
}) {
  const openLink = use(OpenLinkContext);
  const app = useReviewApp(props.threadRef);
  const itemLink = props.itemLink && /^https?:\/\//.test(props.itemLink) ? props.itemLink : null;
  const url = app.url ?? itemLink;
  const open = () => {
    if (url === null) return;
    if (app.url && !props.linksBeside) app.open();
    else openLink(url);
  };
  return (
    <div className="shrink-0 bg-background">
      <AppBar
        url={url}
        environmentId={props.threadRef.environmentId}
        onOpen={open}
        onAsk={app.ask}
        trailing={null}
        agentWorking={props.agentWorking}
      />
    </div>
  );
}

const MODES = [
  {
    id: "handson",
    label: "Hands-on",
    tip: "The agent works each item itself, in the chat, one at a time, and waits for your answers.",
  },
  {
    id: "realtime",
    label: "Realtime",
    tip: "Keep giving feedback: the agent plans, hands items to background helpers and stays free for your next note. Results come back on the items as checks to test.",
  },
  {
    id: "later",
    label: "Later",
    tip: "Your feedback is saved and nothing is sent (no tokens used) until you send it, or the daily pickup does.",
  },
] as const;

/** How the chat's agent works this list; it's told with every change. */
function ModeSwitch(props: {
  readonly mode: WorkMode;
  readonly onChange: (mode: WorkMode) => void;
  readonly saved: number;
  readonly pickup: string;
  readonly canSend: boolean;
  readonly onSendAll: () => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  return (
    <div className="mx-2 mb-1 flex shrink-0 flex-col gap-1">
      <div
        role="radiogroup"
        aria-label="How the agent works this list"
        className="grid grid-cols-3 overflow-hidden rounded-md border text-xs"
      >
        {MODES.map((mode) => (
          <Tip key={mode.id} tip={mode.tip}>
            <button
              type="button"
              role="radio"
              aria-checked={props.mode === mode.id}
              onClick={() => props.mode !== mode.id && props.onChange(mode.id)}
              className={cn(
                "cursor-pointer border-r py-1 last:border-r-0",
                props.mode === mode.id
                  ? "bg-foreground font-medium text-background"
                  : "bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {mode.label}
            </button>
          </Tip>
        ))}
      </div>
      {props.mode === "later" ? (
        <div className="flex items-center gap-1.5 px-0.5 text-2xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            {props.saved > 0
              ? `${props.saved} saved · picked up ${props.pickup}`
              : `Nothing saved · pickup ${props.pickup}`}
          </span>
          {props.saved > 0 ? (
            <Tip
              tip={
                props.canSend
                  ? "Hand all saved feedback to the agent now"
                  : "Open this chat in T3 to send it"
              }
            >
              <Button
                size="xs"
                variant="outline"
                disabled={!props.canSend || sending}
                onClick={() => {
                  setSending(true);
                  void props.onSendAll().finally(() => setSending(false));
                }}
              >
                <SendIcon /> Send all
              </Button>
            </Tip>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const PICKUP_TIMES = ["07:00", "12:00", "17:00", "19:00", "21:00", "23:00"] as const;
const timeLabel = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  const at = new Date();
  at.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  return at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

const TRACK_TONE: Record<"done" | "current" | "todo", string> = {
  done: "border-info/30 bg-info/10 text-info",
  current: "border-warning bg-warning/15 font-semibold text-foreground",
  todo: "bg-muted/40 text-muted-foreground",
};
const BLOCK_LABEL: Record<BlockKind, string> = {
  stuck: "Stuck",
  approval: "Needs your approval",
  question: "Question for you",
  issue: "Issue to know about",
};
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * Above the open item: where it is in the loop (Sent → Picked up → Planned → Building → Ready
 * to test → Done), what the agent last said, anything it raised to Rigo, a stall warning, and
 * in Later mode when it will be picked up.
 */
function ItemBanner(props: {
  readonly item: WorkItem;
  readonly mode: WorkMode;
  readonly laterTime: string;
  readonly pickup: string;
  readonly canSend: boolean;
  readonly onSendNow: () => Promise<void>;
  readonly onSetTime: (time: string) => void;
  readonly onAskStatus: () => Promise<void>;
  readonly onHandBack: () => Promise<void>;
}) {
  const openLink = use(OpenLinkContext);
  // The slim card shows where the item is on its status chip and what's next in Your turn;
  // the banner keeps only what the agent raised, Saved for later and a stall.
  const slim = useReleaseFlag(SLIM_CARD_FLAG);
  const { item } = props;
  const [sending, setSending] = useState(false);
  const [handingBack, setHandingBack] = useState(false);
  const [asked, setAsked] = useState(false);
  const [now, setNow] = useState(() => new Date());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a minute clock for the stall warning
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (item.stashed) return null;
  const s = item.summary;
  const track = itemTrack(item, props.mode);
  const started =
    track.some((step) => step.state !== "todo" && step.id !== "sent") || item.unread.length > 0;
  const saved = props.mode === "later" && item.unread.length > 0 && !item.handedAt;
  const lastAgent = item.comments.filter((comment) => comment.by === "agent").at(-1) ?? null;
  const stalled = stalledMinutes(item, now);
  const needs = [
    s.toTest > 0 ? `${s.toTest} check${s.toTest === 1 ? "" : "s"} to test` : null,
    s.questions > 0 ? `${s.questions} question${s.questions === 1 ? "" : "s"} to answer` : null,
  ].filter(Boolean);
  const box = "flex shrink-0 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs";
  if (!started && !item.block && !s.needsYou && item.status !== "agent") return null;
  if (slim && !item.block && !saved && stalled === null) return null;
  const stallLine =
    stalled !== null ? (
      <p className={cn("flex flex-wrap items-center gap-2 text-warning", !slim && "mt-1.5")}>
        <span>No update from the agent for {stalled} min; it may be stalled.</span>
        <Button
          size="xs"
          variant="outline"
          disabled={!props.canSend || asked}
          onClick={() => {
            setAsked(true);
            void props.onAskStatus();
          }}
        >
          {asked ? "Asked" : "Ask for status"}
        </Button>
      </p>
    ) : null;
  return (
    <div className="flex shrink-0 flex-col gap-1.5">
      {item.block ? (
        <div role="alert" className={cn(box, "border-destructive/50 bg-destructive/10")}>
          <TriangleAlertIcon className="size-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">
            <span className="font-semibold text-destructive">{BLOCK_LABEL[item.block.kind]}:</span>{" "}
            {item.block.text}
            <span className="text-muted-foreground">
              {" "}
              · {clock(item.block.at)} · reply below to answer
            </span>
          </span>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className={cn(box, "border-warning/40 bg-warning/10")}>
          <ClockIcon className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Saved for later.</span> The agent picks this up{" "}
            {props.pickup}
            {item.unread.length > 1 ? ` (${item.unread.length} changes)` : ""}.
          </span>
          <select
            aria-label="Daily pickup time"
            value={props.laterTime}
            onChange={(event) => props.onSetTime(event.target.value)}
            className="cursor-pointer rounded-md border bg-background px-1.5 py-0.5"
          >
            {[...new Set([...PICKUP_TIMES, props.laterTime])].toSorted().map((time) => (
              <option key={time} value={time}>
                Daily at {timeLabel(time)}
              </option>
            ))}
          </select>
          <Tip
            tip={
              props.canSend
                ? `Hand #${item.number} to the agent now`
                : "Open this chat in T3 to send it"
            }
          >
            <Button
              size="xs"
              disabled={!props.canSend || sending}
              onClick={() => {
                setSending(true);
                void props.onSendNow().finally(() => setSending(false));
              }}
            >
              <SendIcon /> Send now
            </Button>
          </Tip>
        </div>
      ) : null}
      {slim ? (
        stallLine ? (
          <div className="rounded-lg border bg-background px-3 py-2 text-xs">{stallLine}</div>
        ) : null
      ) : (
        <div
          onClick={(event) => openLinksBeside(event, openLink)}
          className="rounded-lg border bg-background px-3 py-2 text-xs"
        >
          <ol aria-label="Where this item is" className="flex flex-wrap items-center gap-1">
            {track.map((step, index) => (
              <li key={step.id} className="flex items-center gap-1">
                {index > 0 ? (
                  <ChevronRightIcon aria-hidden className="size-3 text-muted-foreground/60" />
                ) : null}
                <span
                  aria-current={step.state === "current" ? "step" : undefined}
                  className={cn("rounded-md border px-1.5 py-0.5", TRACK_TONE[step.state])}
                >
                  {step.state === "done" ? (
                    <CheckIcon aria-hidden className="mr-0.5 inline size-3" />
                  ) : null}
                  {step.label}
                  {step.at ? (
                    <span className="ml-1 font-normal opacity-70">{clock(step.at)}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
          {lastAgent ? (
            <p className="mt-1.5 line-clamp-2 text-muted-foreground">
              <span className="font-medium text-foreground">Agent · {clock(lastAgent.at)}:</span>{" "}
              <Linked text={lastAgent.text.split("\n")[0] ?? ""} />
            </p>
          ) : null}
          {s.needsYou ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {needs.length > 0 ? (
                <span className="font-medium text-warning">Needs you: {needs.join(" · ")}</span>
              ) : null}
              <Tip tip="Nothing more from you for now: moves it to Agent on it, tells the agent and opens the next item. Checks you didn't test stay on the item; it comes back to you when the agent posts new ones.">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={handingBack}
                  onClick={(event) => {
                    event.stopPropagation();
                    setHandingBack(true);
                    void props.onHandBack().finally(() => setHandingBack(false));
                  }}
                >
                  <UndoIcon /> Back to agent · next
                </Button>
              </Tip>
            </div>
          ) : null}
          {stallLine}
        </div>
      )}
    </div>
  );
}

/**
 * The Work Items list in its groups (Pinned, Needs you, New, Agent on it, Waiting, Parked, Done,
 * Stashed), the later ones folded; the chat's panel and the repo page's card preview share it.
 */
export function ItemGroups(props: {
  readonly items: ReadonlyArray<WorkItem>;
  readonly threadId: string;
  readonly now: Date;
  /** The open item, kept in view even in a folded group. */
  readonly activeId: string | null;
  readonly working: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      {groupItems(props.items).map((group) =>
        group.items.length === 0 ? null : (
          <div key={group.id}>
            {FOLDED_GROUPS.has(group.id) ? (
              <button
                type="button"
                aria-expanded={unfolded.has(group.id)}
                onClick={() =>
                  setUnfolded((open) => {
                    const next = new Set(open);
                    if (!next.delete(group.id)) next.add(group.id);
                    return next;
                  })
                }
                className="mt-2 mb-1.5 flex cursor-pointer items-center gap-1 px-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                <ChevronRightIcon
                  className={cn(
                    "size-3.5 transition-transform",
                    unfolded.has(group.id) && "rotate-90",
                  )}
                />
                {group.label} · {group.items.length}
              </button>
            ) : (
              <div className="mt-2 mb-1.5 flex items-center gap-1.5 px-1 text-xs font-semibold text-muted-foreground">
                {MUTED_GROUPS.has(group.id) ? <AgentDot working={props.working} /> : null}
                {group.label} · {group.items.length}
              </div>
            )}
            {(!FOLDED_GROUPS.has(group.id) ||
            unfolded.has(group.id) ||
            group.items.some((item) => item.id === props.activeId)
              ? group.items
              : []
            ).map((item) => (
              <ListRow
                key={item.id}
                item={item}
                threadId={props.threadId}
                now={props.now}
                active={item.id === props.activeId}
                muted={MUTED_GROUPS.has(group.id)}
                onSelect={() => props.onSelect(item.id)}
              />
            ))}
          </div>
        ),
      )}
    </>
  );
}

/**
 * One item in the list (#7 round 2): its whose-move pill (tap to change), the title, then what is
 * open for Rigo and when it last changed. The row opens the item; the pill opens the picker.
 */
function ListRow(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly active: boolean;
  readonly now: Date;
  /** #10: the agent's item, greyed like disabled; still opens. */
  readonly muted?: boolean;
  readonly onSelect: () => void;
}) {
  const { item } = props;
  const s = item.summary;
  const stage = item.progress?.stage;
  // What sits under the title: what is open for Rigo first, else where the work is.
  const detail = s.blocked
    ? { text: BLOCK_LABEL[s.blocked], tone: "font-semibold text-destructive" }
    : openWork(s)
      ? { text: openWork(s)!, tone: "font-medium text-fuchsia-800" }
      : s.hold
        ? { text: s.hold, tone: "text-muted-foreground" }
        : s.wontDo
          ? { text: s.wontDo, tone: "text-muted-foreground" }
          : item.status === "done" && item.deployedAt === null
            ? { text: "on dev, not deployed", tone: "text-amber-800" }
            : item.status === "agent" && stage
              ? {
                  text:
                    stage === "helper"
                      ? "with a helper"
                      : stage === "planned"
                        ? "planned"
                        : stage === "merged"
                          ? "merged"
                          : "building",
                  tone: "text-muted-foreground",
                }
              : null;
  const replies = props.active ? 0 : newAgentReplies(item);
  return (
    <div
      className={cn(
        "relative mb-1.5 rounded-lg border bg-background hover:border-foreground/25",
        props.active && "border-primary bg-primary/5 ring-2 ring-primary/15",
        item.status === "done" && !props.active && "opacity-80",
        props.muted &&
          !props.active &&
          "opacity-55 grayscale transition-opacity hover:opacity-90 focus-within:opacity-90",
      )}
    >
      <div className="absolute top-1.5 right-1.5 z-10">
        <ItemStatusPopover
          target={{
            threadId: props.threadId,
            item,
            status: item.status,
            move: s.move,
            hold: s.hold,
            wontDo: s.wontDo,
          }}
          // The open item stays open when its new status moves it to another group (#7).
          onChanged={props.active ? props.onSelect : undefined}
        />
      </div>
      <button
        type="button"
        onClick={props.onSelect}
        aria-current={props.active}
        className="block w-full cursor-pointer px-2.5 py-2 text-left"
      >
        <span className="flex flex-wrap items-center gap-1.5 pr-24">
          <TypeTag type={item.type} />
          <span className="text-2xs text-muted-foreground">#{item.number}</span>
          {item.unread.length > 0 ? (
            <Tip
              tip={`The agent hasn't read ${item.unread.length === 1 ? "your change" : `${item.unread.length} changes`} yet: ${item.unread.join("; ")}`}
            >
              <span
                role="img"
                aria-label="Not read by the agent yet"
                className="size-2 rounded-full bg-info"
              />
            </Tip>
          ) : null}
          {replies > 0 ? (
            <Tip tip={`${replies} new from the agent since you last opened this item`}>
              <span
                role="img"
                aria-label="New from the agent"
                className="rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground"
              >
                {replies}
              </span>
            </Tip>
          ) : null}
          {item.pinned ? <PinIcon aria-label="Pinned" className="size-3 text-primary" /> : null}
          {(() => {
            const stage = item.flag?.approved ?? RELEASE_FLAGS.get(flagKey(item))?.stage;
            return stage && stage !== "dev" ? <StagePill stage={stage} /> : null;
          })()}
          {item.urgent ? (
            <span className="text-2xs font-semibold text-destructive">urgent</span>
          ) : null}
        </span>
        <span
          className={cn(
            "mt-1 line-clamp-2 block text-sm leading-snug font-semibold",
            s.wontDo && "text-muted-foreground line-through decoration-1",
          )}
        >
          {item.title}
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-2xs">
          {detail ? (
            <span className={cn("min-w-0 truncate", detail.tone)}>{detail.text}</span>
          ) : null}
          {detail ? <span className="text-muted-foreground">·</span> : null}
          <span className="shrink-0 text-muted-foreground">
            {timeAgo(item.updatedAt, props.now)}
          </span>
        </span>
      </button>
      {props.active ? (
        <span aria-hidden className="absolute top-1/2 -right-[13px] h-0.5 w-3 bg-primary" />
      ) : null}
    </div>
  );
}

/** The current step's colour, matching the status pill: blue while the agent works, purple when it waits on Rigo, green when done. */
const STEP_TONE: Record<(typeof ITEM_STEPS)[number]["id"], string> = {
  added: "border-zinc-500 bg-zinc-500 text-white",
  sorted: "border-zinc-700 bg-zinc-700 text-white",
  agent: "border-sky-600 bg-sky-600 text-white",
  test: "border-fuchsia-600 bg-fuchsia-600 text-white",
  done: "border-emerald-600 bg-emerald-600 text-white",
};

function Steps(props: { readonly status: WorkItem["status"] }) {
  // Waiting and Parked sit beside the track (the chip says which and why).
  if (props.status === "waiting" || props.status === "parked")
    return (
      <div className="rounded-md border border-dashed px-1 py-0.5 text-center text-2xs text-muted-foreground">
        On hold
      </div>
    );
  const status = props.status;
  const at = ITEM_STEPS.findIndex((step) => step.id === status);
  return (
    <div className="flex text-2xs">
      {ITEM_STEPS.map((step, index) => (
        <span
          key={step.id}
          className={cn(
            "-ml-px flex-1 border px-1 py-0.5 text-center first:ml-0 first:rounded-l-md last:rounded-r-md",
            index < at && "bg-muted text-muted-foreground",
            index === at && cn("font-semibold", STEP_TONE[status]),
            index > at && "bg-muted/50 text-muted-foreground",
          )}
        >
          {step.label}
        </span>
      ))}
    </div>
  );
}

function Pictures(props: {
  readonly ids: ReadonlyArray<string>;
  readonly onRemove?: (id: string) => void;
}) {
  if (props.ids.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {props.ids.map((id) => (
        <span key={id} className="relative">
          <a href={imageUrl(id)} target="_blank" rel="noreferrer">
            <img
              src={imageUrl(id)}
              alt=""
              className="h-16 max-w-28 rounded-md border object-cover"
            />
          </a>
          {props.onRemove ? (
            <Tip tip="Remove picture">
              <button
                type="button"
                aria-label="Remove picture"
                onClick={() => props.onRemove?.(id)}
                className="absolute -top-1.5 -right-1.5 cursor-pointer rounded-full border bg-background p-0.5"
              >
                <XIcon className="size-3" />
              </button>
            </Tip>
          ) : null}
        </span>
      ))}
    </div>
  );
}

/**
 * What opening an item does on either card: the agent's new replies count as read after a moment,
 * and Mark up's "Add to #n" files the picture on this item.
 */
function useItemCardWiring(threadId: ScopedThreadRef["threadId"], item: WorkItem): void {
  const unseen = newAgentReplies(item);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the item reads the agent's new replies (after a moment, so a passing click doesn't)
  useEffect(() => {
    if (unseen === 0) return;
    const timer = window.setTimeout(
      () => void changeWorkItems(threadId, { op: "seen", item: item.id }).catch(() => undefined),
      2000,
    );
    return () => window.clearTimeout(timer);
  }, [threadId, item.id, unseen]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mark up's "Add to #n" files the picture on this item
  useEffect(
    () =>
      setMarkupTarget(threadId, {
        label: `#${item.number}`,
        deliver: async (file, note) => {
          const id = await uploadPicture(file);
          await changeWorkItems(threadId, {
            op: "comment",
            item: item.id,
            kind: "shot",
            text: note,
            images: [id],
          });
        },
      }),
    [threadId, item.id, item.number],
  );
}

interface ItemCardProps {
  readonly threadRef: ScopedThreadRef;
  readonly item: WorkItem;
  /** #67: who did what on the item, newest first. */
  readonly activity: ReadonlyArray<ActivityRow>;
  /** #85: the title of the helper chat building it, when a machine reports it. */
  readonly helperTitle?: string | null;
  /** Keeps this card open when pinning or stashing moves it in the list. */
  readonly onKeep: () => void;
  /** The item "Send & next" opens after this one, if any. */
  readonly next: WorkItem | null;
  readonly onNext: () => void;
  /** After Delete (#29): the card closes. */
  readonly onDeleted: () => void;
  /** The chat's mode, for the step trail behind the slim card's status chip. */
  readonly mode: WorkMode;
}

/** One item as a contained card: the slim card behind its flag, today's card otherwise. */
function ItemCard(props: ItemCardProps) {
  const slim = useReleaseFlag(SLIM_CARD_FLAG);
  return slim ? <SlimItemCard {...props} /> : <ClassicItemCard {...props} />;
}

/** Today's card: header, details, comments, and the box to add feedback. */
function ClassicItemCard(props: ItemCardProps) {
  const openLink = use(OpenLinkContext);
  const { item } = props;
  const threadId = props.threadRef.threadId;
  const outcomes = testOutcomes(item);
  const tests = new Map(item.comments.filter((c) => c.kind === "test").map((c) => [c.id, c]));
  const change = (body: Record<string, unknown>) =>
    changeWorkItems(threadId, { item: item.id, ...body }).catch(fail);
  const { open, history } = splitHistory(item);
  const [historyOpen, setHistoryOpen] = useState(false);
  useItemCardWiring(threadId, item);
  return (
    <div
      onClick={(event) => openLinksBeside(event, openLink)}
      className={cn(
        "flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-t-4 bg-background shadow-sm",
        TYPE_STYLE[item.type].edge,
      )}
    >
      <div className="shrink-0 border-b px-3.5 py-2.5">
        <div className="mb-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-2 py-1.5">
          <span className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
            Status
          </span>
          <ItemStatusPopover
            target={{
              threadId,
              item,
              status: item.status,
              move: item.summary.move,
              hold: item.summary.hold,
              wontDo: item.summary.wontDo,
              toTest: item.summary.toTest,
            }}
            onChanged={props.onKeep}
          />
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {item.summary.hold
              ? `${item.status === "waiting" ? "Waiting on" : "Parked"}: ${item.summary.hold}`
              : item.summary.wontDo
                ? `Won't do: ${item.summary.wontDo}`
                : (openWork(item.summary) ?? "")}
          </span>
          {item.status === "done" ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                // The card stays on this item while it moves out of Done (#7).
                props.onKeep();
                void sendItemStatus(
                  { threadId, item },
                  { status: "test" },
                  `#${item.number} reopened`,
                );
              }}
            >
              <Undo2Icon /> Reopen
            </Button>
          ) : (
            <ItemClosePopover target={{ threadId, item }} onClosed={props.onKeep} />
          )}
          <ItemDeletePopover threadId={threadId} item={item} onDeleted={props.onDeleted} />
        </div>
        <div className="flex items-center gap-1.5">
          <TypeTag type={item.type} />
          <span className="text-xs text-muted-foreground">
            #{item.number}
            {item.area ? ` · @${item.area}` : ""}
          </span>
          {item.urgent ? (
            <span className="text-xs font-semibold text-destructive">urgent</span>
          ) : null}
          {item.stashed ? (
            <span className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
              stashed
            </span>
          ) : null}
          <Tip
            tip={
              item.kind === "plumbing"
                ? "Plumbing: passes by the agent's check and the auditor, no test card for you"
                : "UI: passes by your test card on the preview"
            }
          >
            <span className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
              {item.kind === "plumbing" ? "plumbing" : "UI"}
            </span>
          </Tip>
          <span className="ml-auto flex items-center gap-0.5">
            {item.stashed ? null : (
              <IconToggle
                label={item.pinned ? "Unpin" : "Pin to the top"}
                tip={
                  item.pinned ? "Unpin: back to its group" : "Pin: keep it at the top of the list"
                }
                pressed={item.pinned}
                onClick={() => {
                  props.onKeep();
                  void change({ op: "pin", on: !item.pinned });
                }}
              >
                {item.pinned ? <PinOffIcon /> : <PinIcon />}
              </IconToggle>
            )}
            <IconToggle
              label={item.stashed ? "Unstash" : "Stash: set aside, release back to Dev"}
              tip={
                item.stashed
                  ? "Unstash: back into the list"
                  : "Stash: set it aside; its release goes back to Dev"
              }
              pressed={item.stashed}
              onClick={() => {
                props.onKeep();
                void change({ op: "stash", on: !item.stashed });
              }}
            >
              {item.stashed ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
            </IconToggle>
          </span>
        </div>
        <div className="mt-1 mb-1.5 text-base leading-snug font-semibold">{item.title}</div>
        <LinkRow link={item.link} onSave={(link) => void change({ op: "update", link })} />
        <Steps status={item.status} />
        {item.helper ? (
          <p className="mt-1 text-2xs text-muted-foreground">
            Built by helper chat {props.helperTitle ? `“${props.helperTitle}”` : item.helper.thread}
            {" · a failed check goes back to it"}
          </p>
        ) : null}
        {auditLine(item) ? (
          <p
            className={cn(
              "mt-1 text-2xs",
              item.summary.audit === "disputed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {auditLine(item)}
          </p>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5 text-sm">
        <ForYouBox key={item.id} item={item} />
        {open.length > 0 ? (
          <Section label="Open for you">
            {open.map((comment) => (
              <CommentCard
                key={comment.id}
                comment={comment}
                outcome={null}
                testTitle={null}
                onResult={(outcome) => void change({ op: "result", test: comment.id, outcome })}
                onAnswer={(answer) => void change({ op: "answer", question: comment.id, answer })}
              />
            ))}
          </Section>
        ) : null}
        <Section label="Details">
          {item.details ? <RichText text={item.details} /> : <Muted>None</Muted>}
          {item.right ? (
            <p className="mt-1.5">
              <span className="text-muted-foreground">Right looks like: </span>
              {item.right}
            </p>
          ) : null}
          <Pictures ids={item.images} />
        </Section>
        <Release item={item} onChange={(body) => void change({ op: "flag", ...body })} />
        <section className="mb-3">
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((value) => !value)}
            className="mb-1.5 flex cursor-pointer items-center gap-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
          >
            <ChevronRightIcon
              className={cn("size-3.5 transition-transform", historyOpen && "rotate-90")}
            />
            History ({history.length})
          </button>
          {historyOpen && history.length === 0 ? (
            <Muted>Nothing yet. The agent posts things to test here.</Muted>
          ) : null}
          {(historyOpen ? history : []).map((comment) => (
            <CommentCard
              key={comment.id}
              comment={comment}
              outcome={outcomes.get(comment.id) ?? null}
              testTitle={comment.testId ? (tests.get(comment.testId)?.text ?? null) : null}
              onResult={(outcome) => void change({ op: "result", test: comment.id, outcome })}
              onAnswer={(answer) => void change({ op: "answer", question: comment.id, answer })}
            />
          ))}
        </section>
        <ActivityList rows={props.activity} />
      </div>
      <FeedbackBox
        threadRef={props.threadRef}
        item={item}
        next={props.next}
        onNext={props.onNext}
      />
    </div>
  );
}

/** The step trail behind the slim card's status chip: where the item is, with times. */
function StepTrail(props: { readonly item: WorkItem; readonly mode: WorkMode }) {
  const { item } = props;
  const reason = item.summary.hold
    ? `${item.status === "waiting" ? "Waiting on" : "Parked"}: ${item.summary.hold}`
    : item.summary.wontDo
      ? `Won't do: ${item.summary.wontDo}`
      : openWork(item.summary);
  return (
    <div className="mb-2 border-b pb-2 text-xs">
      <div className="mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        Where it is
      </div>
      <ol aria-label="Where this item is" className="flex flex-col gap-0.5">
        {itemTrack(item, props.mode).map((step) => (
          <li
            key={step.id}
            aria-current={step.state === "current" ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5",
              step.state === "todo" && "text-muted-foreground",
              step.state === "current" && "font-semibold",
            )}
          >
            {step.state === "done" ? (
              <CheckIcon aria-hidden className="size-3 text-info" />
            ) : (
              <span
                aria-hidden
                className={cn(
                  "mx-[3px] size-1.5 rounded-full",
                  step.state === "current" ? "bg-warning" : "bg-muted-foreground/40",
                )}
              />
            )}
            {step.label}
            {step.at ? <span className="font-normal opacity-70">{clock(step.at)}</span> : null}
          </li>
        ))}
      </ol>
      {reason ? <p className="mt-1 text-muted-foreground">{reason}</p> : null}
    </div>
  );
}

/**
 * The ⋯ menu on the slim card: what used to fill its header (kind, area, link, who built
 * it, pin and stash, close, delete), the item's details and release, and the full history.
 */
function ItemMoreMenu(props: {
  readonly threadId: ScopedThreadRef["threadId"];
  readonly item: WorkItem;
  readonly activity: ReadonlyArray<ActivityRow>;
  readonly helperTitle?: string | null | undefined;
  readonly onKeep: () => void;
  readonly onDeleted: () => void;
  readonly change: (body: Record<string, unknown>) => void;
}) {
  const { item, threadId, change } = props;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip tip="Details: link, who built it, kind, release and history">
        <PopoverTrigger
          aria-label={`More on #${item.number}`}
          render={
            <button
              type="button"
              className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            />
          }
        >
          <EllipsisIcon className="size-4" />
        </PopoverTrigger>
      </Tip>
      <PopoverPopup align="end" width="lg" padding="compact">
        {open ? (
          <div className="flex max-h-[70vh] flex-col overflow-y-auto text-sm">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <TypeTag type={item.type} />
              <span className="text-xs text-muted-foreground">
                #{item.number}
                {item.area ? ` · @${item.area}` : ""}
              </span>
              <Tip
                tip={
                  item.kind === "plumbing"
                    ? "Plumbing: passes by the agent's check and the auditor, no test card for you"
                    : "UI: passes by your test card on the preview"
                }
              >
                <span className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
                  {item.kind === "plumbing" ? "plumbing" : "UI"}
                </span>
              </Tip>
              {item.stashed ? (
                <span className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
                  stashed
                </span>
              ) : null}
              <span className="ml-auto flex items-center gap-0.5">
                {item.stashed ? null : (
                  <IconToggle
                    label={item.pinned ? "Unpin" : "Pin to the top"}
                    tip={
                      item.pinned
                        ? "Unpin: back to its group"
                        : "Pin: keep it at the top of the list"
                    }
                    pressed={item.pinned}
                    onClick={() => {
                      props.onKeep();
                      change({ op: "pin", on: !item.pinned });
                    }}
                  >
                    {item.pinned ? <PinOffIcon /> : <PinIcon />}
                  </IconToggle>
                )}
                <IconToggle
                  label={item.stashed ? "Unstash" : "Stash: set aside, release back to Dev"}
                  tip={
                    item.stashed
                      ? "Unstash: back into the list"
                      : "Stash: set it aside; its release goes back to Dev"
                  }
                  pressed={item.stashed}
                  onClick={() => {
                    props.onKeep();
                    change({ op: "stash", on: !item.stashed });
                  }}
                >
                  {item.stashed ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                </IconToggle>
              </span>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {item.status === "done" ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    props.onKeep();
                    void sendItemStatus(
                      { threadId, item },
                      { status: "test" },
                      `#${item.number} reopened`,
                    );
                  }}
                >
                  <Undo2Icon /> Reopen
                </Button>
              ) : (
                <ItemClosePopover target={{ threadId, item }} onClosed={props.onKeep} />
              )}
              <ItemDeletePopover threadId={threadId} item={item} onDeleted={props.onDeleted} />
            </div>
            <LinkRow link={item.link} onSave={(link) => change({ op: "update", link })} />
            {item.helper ? (
              <p className="mb-2 text-xs text-muted-foreground">
                Built by helper chat{" "}
                {props.helperTitle ? `“${props.helperTitle}”` : item.helper.thread}
                {" · a failed check goes back to it"}
              </p>
            ) : null}
            {auditLine(item) ? (
              <p className="mb-2 text-xs text-muted-foreground">{auditLine(item)}</p>
            ) : null}
            <Section label="Details">
              {item.details ? <RichText text={item.details} /> : <Muted>None</Muted>}
              {item.right ? (
                <p className="mt-1.5">
                  <span className="text-muted-foreground">Right looks like: </span>
                  {item.right}
                </p>
              ) : null}
              <Pictures ids={item.images} />
            </Section>
            <Release item={item} onChange={(body) => change({ op: "flag", ...body })} />
            <ActivityList rows={props.activity} />
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

const firstLine = (text: string) => text.split("\n")[0] ?? "";

/**
 * The item card slimmed down. One status chip (tap it for the step trail, or to change the
 * status), one Your turn block for what Rigo does now, the conversation in the rest of the height,
 * the details in the ⋯ menu, and one reply box typed Answer / Feedback / Other.
 */
function SlimItemCard(props: ItemCardProps) {
  const openLink = use(OpenLinkContext);
  const { item } = props;
  const threadId = props.threadRef.threadId;
  const outcomes = testOutcomes(item);
  const tests = new Map(item.comments.filter((c) => c.kind === "test").map((c) => [c.id, c]));
  const change = (body: Record<string, unknown>) =>
    void changeWorkItems(threadId, { item: item.id, ...body }).catch(fail);
  const { open, history } = splitHistory(item);
  const [turn, setTurn] = useState(0);
  const at = Math.min(turn, Math.max(open.length - 1, 0));
  const current = open[at] ?? null;
  const question = current?.kind === "question" ? current : null;
  const [picked, setPicked] = useState<ReplyType | null>(null);
  const replyType: ReplyType = picked ?? (question ? "answer" : "other");
  // After Fail…: the reply box asks what failed (the fail itself is recorded at once, as before).
  const [hint, setHint] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const focusReply = () =>
    cardRef.current?.querySelector<HTMLTextAreaElement>("[data-reply-box] textarea")?.focus();
  useItemCardWiring(threadId, item);
  const next = item.forYou.next ?? (item.summary.needsYou ? nextFallback(item) : null);
  const kicker = "text-2xs font-semibold tracking-wide uppercase";
  return (
    <div
      ref={cardRef}
      onClick={(event) => openLinksBeside(event, openLink)}
      className={cn(
        "flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-t-4 bg-background shadow-sm",
        TYPE_STYLE[item.type].edge,
      )}
    >
      <div className="flex shrink-0 items-start gap-2 border-b px-3.5 py-2">
        <div className="min-w-0 flex-1 text-base leading-snug font-semibold">
          <span className="font-normal text-muted-foreground">#{item.number}</span> {item.title}
          {item.urgent ? (
            <span className="ms-1.5 text-xs font-semibold text-destructive">urgent</span>
          ) : null}
        </div>
        <ItemStatusPopover
          target={{
            threadId,
            item,
            status: item.status,
            move: item.summary.move,
            hold: item.summary.hold,
            wontDo: item.summary.wontDo,
            toTest: item.summary.toTest,
          }}
          onChanged={props.onKeep}
          trail={<StepTrail item={item} mode={props.mode} />}
        />
        <ItemMoreMenu
          threadId={threadId}
          item={item}
          activity={props.activity}
          helperTitle={props.helperTitle}
          onKeep={props.onKeep}
          onDeleted={props.onDeleted}
          change={change}
        />
      </div>
      {item.summary.audit === "disputed" && auditLine(item) ? (
        <p className="shrink-0 border-b px-3.5 py-1 text-2xs text-destructive">{auditLine(item)}</p>
      ) : null}
      {current ? (
        <section
          aria-label="Your turn"
          className="max-h-[45%] shrink-0 overflow-y-auto border-b bg-info/5 px-3.5 py-2.5 text-sm"
        >
          <div className={cn(kicker, "mb-1 text-info")}>
            Your turn · {current.kind === "test" ? "check" : "question"} {at + 1} of {open.length}
          </div>
          {current.kind === "test" ? (
            <>
              <RichText text={current.text} className="[&>p:first-child]:font-semibold" />
              {current.preview ? (
                <a
                  href={current.preview}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-xs text-info underline-offset-2 hover:underline"
                >
                  Open preview <ExternalLinkIcon className="size-3" />
                </a>
              ) : null}
              {current.pass ? (
                <div className="mt-1 text-xs text-muted-foreground">
                  <span className="font-medium">Passing:</span>
                  <RichText text={current.pass} />
                </div>
              ) : null}
              <Pictures ids={current.images} />
            </>
          ) : (
            <Linked text={current.text} />
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {current.kind === "test" ? (
              <>
                <Tip tip="Records the fail now (it goes back to the agent), then asks what failed">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      change({ op: "result", test: current.id, outcome: "fail" });
                      setHint(`What failed in “${firstLine(current.text)}”?`);
                      focusReply();
                    }}
                  >
                    Fail…
                  </Button>
                </Tip>
                <Button
                  size="xs"
                  onClick={() => change({ op: "result", test: current.id, outcome: "pass" })}
                >
                  Pass
                </Button>
              </>
            ) : (
              current.options.map((option) => (
                <Button
                  key={option}
                  size="xs"
                  variant="outline"
                  onClick={() => change({ op: "answer", question: current.id, answer: option })}
                >
                  {option}
                </Button>
              ))
            )}
            {open.length > 1 ? (
              <Button
                size="xs"
                variant="ghost"
                className="ms-auto"
                onClick={() => setTurn((at + 1) % open.length)}
              >
                Next <ChevronRightIcon />
              </Button>
            ) : null}
          </div>
        </section>
      ) : next ? (
        <section aria-label="Your turn" className="shrink-0 border-b bg-info/5 px-3.5 py-2 text-sm">
          <span className={cn(kicker, "me-2 text-info")}>Your turn</span>
          <Linked text={next} />
        </section>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5 text-sm">
        <div className={cn(kicker, "mb-1.5 text-muted-foreground")}>Conversation</div>
        {item.details ? (
          <div className="mb-2 rounded-lg border border-dashed px-3 py-2 text-muted-foreground">
            <div className={detailsOpen ? undefined : "line-clamp-2"}>
              <RichText text={item.details} />
            </div>
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((value) => !value)}
              className="mt-0.5 cursor-pointer text-2xs font-medium hover:text-foreground"
            >
              {detailsOpen ? "Less" : "What was asked: show all"}
            </button>
          </div>
        ) : null}
        {history.length === 0 ? (
          <Muted>Nothing yet. The agent's replies and yours show here.</Muted>
        ) : (
          history.map((comment) => (
            <CommentCard
              key={comment.id}
              comment={comment}
              outcome={outcomes.get(comment.id) ?? null}
              testTitle={comment.testId ? (tests.get(comment.testId)?.text ?? null) : null}
              onResult={(outcome) => change({ op: "result", test: comment.id, outcome })}
              onAnswer={(answer) => change({ op: "answer", question: comment.id, answer })}
            />
          ))
        )}
      </div>
      <FeedbackBox
        threadRef={props.threadRef}
        item={item}
        next={props.next}
        onNext={props.onNext}
        typed={{
          type: replyType,
          onType: setPicked,
          question,
          hint,
          onSent: () => {
            setHint(null);
            setPicked(null);
          },
        }}
      />
    </div>
  );
}

function IconToggle(props: {
  readonly label: string;
  readonly tip: string;
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <Tip tip={props.tip}>
      <button
        type="button"
        aria-label={props.label}
        aria-pressed={props.pressed}
        onClick={props.onClick}
        className={cn(
          "cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4",
          props.pressed && "text-primary",
        )}
      >
        {props.children}
      </button>
    </Tip>
  );
}

const STAGE_TONE: Record<FlagStage, string> = {
  dev: "bg-muted text-muted-foreground",
  me: "bg-warning/10 text-warning",
  everyone: "bg-info/10 text-info",
};
const stageIndex = (stage: FlagStage) => FLAG_STAGES.findIndex((entry) => entry.id === stage);
const stageLabel = (stage: FlagStage) => FLAG_STAGES.find((entry) => entry.id === stage)?.label;

function StagePill(props: { readonly stage: FlagStage }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 text-2xs",
        STAGE_TONE[props.stage],
      )}
    >
      <FlagIcon className="size-2.5" />
      {stageLabel(props.stage)}
    </span>
  );
}

/** Copies text and says so for a moment. */
function useCopy() {
  const [copied, setCopied] = useState(false);
  return {
    copied,
    copy: (text: string) => {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }, fail);
    },
  };
}

/**
 * The release flag this item ships behind: its own id, nothing to name. Rigo approves the stage;
 * the code's stage (release-flags.json) catches up with the next deploy, and the row says so.
 */
function Release(props: {
  readonly item: WorkItem;
  readonly onChange: (body: { stage: FlagStage } | { flagged: boolean }) => void;
}) {
  const { item } = props;
  const key = flagKey(item);
  const { copied, copy } = useCopy();
  const flagSwitch = (
    <Tip
      tip={
        item.flagged
          ? "Flag on (the default): the agent builds this behind its release flag. The preview shows it; live keeps it dark until a release batch with it goes out. Click to ship it without one."
          : "Flag off: it ships as is, so it holds every release batch back until it passes. Click to put it behind its release flag."
      }
    >
      <button
        type="button"
        role="switch"
        aria-checked={item.flagged}
        onClick={() => props.onChange({ flagged: !item.flagged })}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-xs",
          item.flagged
            ? "border-info/40 bg-info/10 text-info"
            : "bg-background text-muted-foreground",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "relative h-3 w-5 rounded-full transition-colors",
            item.flagged ? "bg-info" : "bg-muted-foreground/30",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 size-2 rounded-full bg-background transition-all",
              item.flagged ? "left-2.5" : "left-0.5",
            )}
          />
        </span>
        Flag {item.flagged ? "on" : "off"}
      </button>
    </Tip>
  );
  if (!item.flagged || item.unflaggable)
    return (
      <Section label="Release">
        <div className="flex flex-wrap items-center gap-2">{flagSwitch}</div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {item.unflaggable
            ? `Can't sit behind a flag (${item.unflaggable}). `
            : item.flagOff === "rigo"
              ? "Flag switched off by you. "
              : "No release flag (made before flags existed). "}
          {item.reverted
            ? "Its merge was reverted from the dev branch, so it doesn't hold a release back."
            : "It ships as is, so every release batch waits until it passes or is reverted."}
        </p>
      </Section>
    );
  const inCode = RELEASE_FLAGS.get(key);
  // Until Rigo picks a stage on the card, the code's stage is the approved one.
  const approved = item.flag?.approved ?? inCode?.stage ?? "dev";
  return (
    <Section label="Release">
      <div className="flex flex-wrap items-center gap-2">
        {flagSwitch}
        <Tip tip="Copy the flag id: the code checks this id to show or hide the work">
          <button
            type="button"
            onClick={() => copy(key)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-xs hover:bg-muted"
          >
            <FlagIcon className="size-3" />#{key}
            {copied ? <CheckIcon className="size-3 text-info" /> : <CopyIcon className="size-3" />}
          </button>
        </Tip>
        <div
          role="radiogroup"
          aria-label="Approved stage"
          className="inline-flex overflow-hidden rounded-md border text-xs"
        >
          {FLAG_STAGES.map((stage) => (
            <Tip key={stage.id} tip={STAGE_TIP[stage.id]}>
              <button
                type="button"
                role="radio"
                aria-checked={approved === stage.id}
                disabled={item.stashed}
                onClick={() => props.onChange({ stage: stage.id })}
                className={cn(
                  "cursor-pointer border-r px-2 py-0.5 last:border-r-0 disabled:cursor-not-allowed disabled:opacity-50",
                  approved === stage.id ? "bg-foreground text-background" : "bg-background",
                )}
              >
                {stage.label}
              </button>
            </Tip>
          ))}
        </div>
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {!inCode
          ? "Not in the code yet: the agent puts the work behind this id when it starts."
          : stageIndex(approved) > stageIndex(inCode.stage)
            ? `In code: ${stageLabel(inCode.stage)}. ${stageLabel(approved)} ships with the next deploy.`
            : stageIndex(approved) < stageIndex(inCode.stage)
              ? `In code: ${stageLabel(inCode.stage)}. Goes back to ${stageLabel(approved)} with the next deploy.`
              : `In code: ${stageLabel(inCode.stage)}.`}
        {item.stashed ? " Stashed items stay at Dev." : ""}
      </p>
    </Section>
  );
}

const STAGE_TIP: Record<FlagStage, string> = {
  dev: "Dev: only in dev builds",
  me: "Me: live, for you only (marked with a dashed outline)",
  everyone: "Everyone: released",
};

/** The item's link: shown clean (host, then path), opened beside, copied, or edited in place. */
function LinkRow(props: { readonly link: string | null; readonly onSave: (link: string) => void }) {
  const openLink = use(OpenLinkContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const { copied, copy } = useCopy();
  const startEdit = () => {
    setDraft(props.link ?? "");
    setEditing(true);
  };
  const save = () => {
    setEditing(false);
    const next = draft.trim();
    if (next !== (props.link ?? "")) props.onSave(next);
  };
  if (editing)
    return (
      <div className="mb-2 flex items-center gap-1.5">
        <LinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          size="sm"
          autoFocus
          value={draft}
          aria-label="Link"
          placeholder="https://…"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              save();
            }
            if (event.key === "Escape") setEditing(false);
          }}
        />
      </div>
    );
  if (!props.link)
    return (
      <button
        type="button"
        onClick={startEdit}
        className="mb-2 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <LinkIcon className="size-3.5" /> Add a link
      </button>
    );
  const { host, rest } = cleanUrl(props.link);
  const tool =
    "cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div className="mb-2 flex min-w-0 items-center gap-1 rounded-md border bg-muted/30 py-0.5 pr-0.5 pl-2 text-xs">
      <LinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <Tip tip={`Open beside the item: ${props.link}`}>
        <button
          type="button"
          onClick={() => openLink(props.link!)}
          className="min-w-0 flex-1 cursor-pointer truncate text-left hover:underline"
        >
          <span className="font-medium">{host}</span>
          <span className="text-muted-foreground">{rest}</span>
        </button>
      </Tip>
      <Tip tip={copied ? "Copied" : "Copy the link"}>
        <button
          type="button"
          aria-label="Copy the link"
          onClick={() => copy(props.link!)}
          className={tool}
        >
          {copied ? (
            <CheckIcon className="size-3.5 text-info" />
          ) : (
            <CopyIcon className="size-3.5" />
          )}
        </button>
      </Tip>
      <Tip tip="Open in a new tab">
        <a
          href={props.link}
          target="_blank"
          rel="noreferrer"
          aria-label="Open in a new tab"
          className={tool}
        >
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </Tip>
      <Tip tip="Edit the link">
        <button type="button" aria-label="Edit the link" onClick={startEdit} className={tool}>
          <PencilIcon className="size-3.5" />
        </button>
      </Tip>
    </div>
  );
}

function Section(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <section className="mb-3">
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        {props.label}
      </h3>
      {props.children}
    </section>
  );
}

/** The shortcut key shown on the buttons: Cmd on a Mac, Ctrl elsewhere. */
const MOD = typeof navigator !== "undefined" && isMacPlatform(navigator.platform) ? "⌘" : "Ctrl ";

const Muted = (props: { readonly children: React.ReactNode }) => (
  <p className="text-muted-foreground">{props.children}</p>
);

const fromAgent = (comment: ItemComment) => comment.by === "agent";

/** The chip on a typed reply in the history. */
const REPLY_TONE: Record<ReplyType, string> = {
  answer: "bg-info/10 text-info",
  feedback: "bg-primary/10 text-primary",
  other: "bg-muted text-muted-foreground",
};
const REPLY_TIP: Record<ReplyType, string> = {
  answer: "Answer: to the agent's question",
  feedback:
    "Feedback: how the agent should work or respond. Kept as a training note for it; the review agent checks it in its audit",
  other: "Other: anything else about this item",
};

function CommentCard(props: {
  readonly comment: ItemComment;
  readonly outcome: "pass" | "fail" | null;
  readonly testTitle: string | null;
  readonly onResult: (outcome: "pass" | "fail") => void;
  readonly onAnswer: (answer: string) => void;
}) {
  const { comment } = props;
  if ((comment.kind === "test" || comment.kind === "question") && comment.withdrawnAt) {
    return (
      <div className="mb-2 rounded-lg border border-dashed px-3 py-2 text-muted-foreground">
        <Kicker>Withdrawn by the agent</Kicker>
        <div className="line-through">{comment.text}</div>
        {comment.withdrawReason ? <div className="text-xs">{comment.withdrawReason}</div> : null}
      </div>
    );
  }
  if (comment.kind === "test") {
    return (
      <div className="mb-2 rounded-lg border border-l-4 border-l-success px-3 py-2">
        <Kicker>
          To test
          {comment.history.length > 0 ? (
            <Tip
              tip={`Updated by the agent. Before: ${comment.history
                .map((old) => old.text)
                .join(" → ")}`}
            >
              <span className="ms-1.5 normal-case">· updated</span>
            </Tip>
          ) : null}
        </Kicker>
        <RichText text={comment.text} className="[&>p:first-child]:font-semibold" />
        {comment.pass ? (
          <div className="mt-1 text-xs text-muted-foreground">
            <span className="font-medium">Pass:</span>
            <RichText text={comment.pass} />
          </div>
        ) : null}
        {comment.build || comment.preview ? (
          <div className="text-xs text-muted-foreground">
            {comment.build ? `Build ${comment.build.slice(0, 7)}` : null}
            {comment.build && comment.preview ? " · " : null}
            {comment.preview ? (
              <a
                href={comment.preview}
                target="_blank"
                rel="noreferrer"
                className="text-info underline-offset-2 hover:underline"
              >
                Open preview
              </a>
            ) : null}
          </div>
        ) : null}
        <Pictures ids={comment.images} />
        <div className="mt-1.5 flex gap-1.5">
          <Button
            size="xs"
            variant={props.outcome === "pass" ? "default" : "outline"}
            aria-pressed={props.outcome === "pass"}
            onClick={() => props.onResult("pass")}
          >
            Pass
          </Button>
          <Button
            size="xs"
            variant={props.outcome === "fail" ? "destructive" : "outline"}
            aria-pressed={props.outcome === "fail"}
            onClick={() => props.onResult("fail")}
          >
            Fail
          </Button>
        </div>
      </div>
    );
  }
  if (comment.kind === "decided") {
    // #75: a decision Rigo made, wherever he made it; the item is the record.
    return (
      <div className="mb-2 rounded-lg border border-l-4 border-success/30 border-l-success bg-success/5 px-3 py-2">
        <Kicker tone="text-success">Decided</Kicker>
        <RichText text={comment.text} />
        {comment.source ? (
          <div className="mt-1 text-xs text-muted-foreground">Where: {comment.source}</div>
        ) : null}
      </div>
    );
  }
  if (comment.kind === "question") {
    return (
      <div className="mb-2 rounded-lg border border-l-4 border-l-warning px-3 py-2">
        <Kicker>{comment.withDev ? "Helper question · with the dev thread" : "Question"}</Kicker>
        <div>
          <Linked text={comment.text} />
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {comment.options.map((option) => (
            <Button
              key={option}
              size="xs"
              variant={comment.answer?.text === option ? "default" : "outline"}
              onClick={() => props.onAnswer(option)}
            >
              {option}
            </Button>
          ))}
        </div>
        {comment.answer && !comment.options.includes(comment.answer.text) ? (
          <div className="mt-1 text-xs text-muted-foreground">You: {comment.answer.text}</div>
        ) : null}
      </div>
    );
  }
  if (comment.kind === "interpretation") {
    return (
      <div className="mb-2 rounded-lg border border-l-4 border-primary/30 border-l-primary bg-primary/5 px-3 py-2">
        <Kicker tone="text-primary">What I took from your review</Kicker>
        <RichText text={comment.text} />
      </div>
    );
  }
  if (fromAgent(comment)) {
    return (
      <div className="mb-2 rounded-lg border px-3 py-2">
        <Kicker>Agent</Kicker>
        <Note text={comment.text} />
        <Pictures ids={comment.images} />
      </div>
    );
  }
  // Rigo's raw input: small and grey, it's data for the agent.
  const chip =
    comment.kind === "result"
      ? comment.outcome === "pass"
        ? { text: "PASS", tone: "bg-success/10 text-success" }
        : { text: "FAIL", tone: "bg-destructive/10 text-destructive" }
      : comment.reply
        ? { text: comment.reply.toUpperCase(), tone: REPLY_TONE[comment.reply] }
        : { text: comment.kind.toUpperCase(), tone: "bg-muted text-muted-foreground" };
  return (
    <div className="mb-1.5 rounded-lg border border-dashed bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground">
      <span className={cn("mr-1.5 rounded px-1 font-semibold", chip.tone)}>{chip.text}</span>
      {props.testTitle ? <span className="text-foreground">{props.testTitle}</span> : null}
      {comment.text && props.testTitle ? <span>: {comment.text}</span> : null}
      {comment.text && !props.testTitle ? <Note text={comment.text} /> : null}
      <Pictures ids={comment.images} />
    </div>
  );
}

function Kicker(props: { readonly children: React.ReactNode; readonly tone?: string }) {
  return (
    <div
      className={cn(
        "mb-0.5 text-2xs font-semibold tracking-wide uppercase",
        props.tone ?? "text-muted-foreground",
      )}
    >
      {props.children}
    </div>
  );
}

/** A note as light markdown (bold, lists, code), the same renderer as the chat. */
function Note(props: { readonly text: string }) {
  return <ChatMarkdown text={props.text} cwd={undefined} className="text-sm text-foreground" />;
}

/** Wraps the selection in `mark`, or prefixes each selected line with `line`. */
function format(box: HTMLTextAreaElement, how: { wrap: string } | { line: string }): string {
  const { selectionStart: from, selectionEnd: to, value } = box;
  if ("wrap" in how) {
    return value.slice(0, from) + how.wrap + value.slice(from, to) + how.wrap + value.slice(to);
  }
  const lineStart = value.lastIndexOf("\n", from - 1) + 1;
  const block = value
    .slice(lineStart, to)
    .split("\n")
    .map((line) => (line.startsWith(how.line) ? line : how.line + line))
    .join("\n");
  return value.slice(0, lineStart) + block + value.slice(to);
}

/** The hub's limit on an answer's length; a longer Answer goes in as a typed note. */
const ANSWER_MAX = 1000;

/**
 * The feedback box pinned to the card: a note (light markdown, or dictated), pasted pictures, a
 * screenshot of the browser, or Mark up on it; everything goes to this item.
 */
function FeedbackBox(props: {
  readonly threadRef: ScopedThreadRef;
  readonly item: WorkItem;
  readonly next: WorkItem | null;
  readonly onNext: () => void;
  /** The slim card's one reply box: the reply's type, and what an Answer answers. */
  readonly typed?: {
    readonly type: ReplyType;
    readonly onType: (type: ReplyType) => void;
    /** The open question in Your turn: an Answer to it is recorded as its answer. */
    readonly question: ItemComment | null;
    /** After Fail…: what to ask in the box. */
    readonly hint: string | null;
    readonly onSent: () => void;
  };
}) {
  const { typed } = props;
  const [text, setText] = useState("");
  const [pictures, setPictures] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // T3's own voice input (the chat box's setup, Alt+V) when this machine has it; the browser's
  // speech recognition otherwise.
  const speech = useTextFieldSpeech({
    environmentId: props.threadRef.environmentId,
    ownerKey: JSON.stringify(["work-item", props.threadRef.threadId, props.item.id]),
    text,
    textareaRef,
    onTextChange: setText,
    disabled: busy,
  });
  const dictation = useDictation((heard) =>
    setText((current) =>
      current && !current.endsWith(" ") ? `${current} ${heard}` : current + heard,
    ),
  );
  const listening =
    dictation.listening || (speech.state.phase !== "idle" && speech.state.phase !== "error");
  const textarea = () => boxRef.current?.querySelector("textarea") ?? null;
  const apply = (how: { wrap: string } | { line: string }) => {
    const box = textarea();
    if (!box) return;
    const caret = box.selectionStart + ("wrap" in how ? how.wrap.length : how.line.length);
    const empty = box.selectionStart === box.selectionEnd;
    setText(format(box, how));
    box.focus();
    // With nothing selected, type straight into the new markers.
    if (empty) requestAnimationFrame(() => box.setSelectionRange(caret, caret));
  };
  const screenshot = () => {
    screenshotBrowser(props.threadRef)
      .then((id) =>
        id
          ? setPictures((list) => [...list, id])
          : fail(new Error("Open a page in the browser on the right first.")),
      )
      .catch(fail);
  };
  const markUp = () => {
    void markUpBrowser(props.threadRef).then(
      (opened) => opened || fail(new Error("Open a page in the browser on the right first.")),
    );
  };
  const [askMarkup, setAskMarkup] = useState(false);
  // Whether the send waiting on the mark-up question was "Send & next".
  const [thenNext, setThenNext] = useState(false);
  const send = async (markup?: "attach" | "skip", andNext = thenNext) => {
    if (markup === undefined && pendingMarkup(props.threadRef)) {
      setThenNext(andNext);
      setAskMarkup(true);
      return;
    }
    setThenNext(false);
    setAskMarkup(false);
    dictation.stop();
    if (speech.state.phase === "recording") await speech.stop();
    setBusy(true);
    await settle(
      async () => {
        try {
          const taken = markup === "attach" ? await takePendingMarkup(props.threadRef) : null;
          const images = taken ? [...pictures, taken.id] : pictures;
          const note = [text.trim(), taken?.note ?? ""].filter(Boolean).join("\n\n");
          if (!note && images.length === 0 && !andNext) return;
          if (note || images.length > 0) {
            // An Answer to the open question is its answer (a Decided entry, as a tapped
            // option is); anything else is a note carrying its type.
            const answers =
              typed?.type === "answer" &&
              typed.question !== null &&
              images.length === 0 &&
              note.length <= ANSWER_MAX;
            await changeWorkItems(
              props.threadRef.threadId,
              answers
                ? { op: "answer", item: props.item.id, question: typed.question?.id, answer: note }
                : {
                    op: "comment",
                    item: props.item.id,
                    kind: images.length > 0 ? "shot" : "note",
                    text: note,
                    images,
                    ...(typed ? { reply: typed.type } : {}),
                  },
            );
            setText("");
            setPictures([]);
            typed?.onSent();
          }
          // Moving on means he's done here for now: hand it back so it leaves Needs you.
          if (andNext && props.item.summary.needsYou)
            await changeWorkItems(props.threadRef.threadId, {
              op: "handback",
              item: props.item.id,
            });
          if (andNext) props.onNext();
        } catch (error) {
          fail(error);
        }
      },
      () => {
        setBusy(false);
      },
    );
  };
  const tool =
    "cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div ref={boxRef} data-reply-box className="shrink-0 border-t bg-muted/20 px-3 py-2">
      {typed ? (
        <div role="radiogroup" aria-label="Reply type" className="mb-1 flex items-center gap-1">
          {REPLY_TYPES.map((entry) => (
            <Tip key={entry.id} tip={REPLY_TIP[entry.id]}>
              <button
                type="button"
                role="radio"
                aria-checked={typed.type === entry.id}
                onClick={() => typed.onType(entry.id)}
                className={cn(
                  "cursor-pointer rounded-full border px-2 py-0.5 text-2xs font-semibold",
                  typed.type === entry.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {entry.label}
              </button>
            </Tip>
          ))}
          {listening ? (
            <span className="ms-auto flex items-center gap-1 text-2xs font-semibold text-destructive">
              <span className="size-1.5 animate-pulse rounded-full bg-destructive" /> Listening
            </span>
          ) : null}
        </div>
      ) : (
        <div
          className={cn(
            "mb-1 flex items-center gap-1.5 text-2xs font-semibold",
            listening ? "text-destructive" : "text-primary",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              listening ? "animate-pulse bg-destructive" : "bg-primary",
            )}
          />
          {listening
            ? `Listening: your words go into this note for #${props.item.number}`
            : `Your feedback goes to #${props.item.number}`}
        </div>
      )}
      <Pictures
        ids={pictures}
        onRemove={(id) => setPictures((list) => list.filter((entry) => entry !== id))}
      />
      <Textarea
        ref={textareaRef}
        readOnly={speech.freezesEditor}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          picturesFrom(event)
            .then((ids) => ids.length > 0 && setPictures((list) => [...list, ...ids]))
            .catch(fail);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void send(undefined, event.shiftKey);
          }
          // Alt+V dictates; without T3's voice input here, the browser's does.
          if (
            !speech.available &&
            dictation.supported &&
            event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            event.code === "KeyV"
          ) {
            event.preventDefault();
            dictation.toggle();
          }
        }}
        placeholder={
          listening
            ? "Listening… speak, then press the mic (or Alt+V) again"
            : typed?.hint
              ? `${typed.hint} (Ctrl+Enter sends)`
              : typed
                ? typed.type === "answer" && typed.question
                  ? "Your answer to the agent's question… (Ctrl+Enter sends)"
                  : "Message the agent, or paste a screenshot… (Ctrl+Enter sends, Alt+V dictates)"
                : "Note, or paste a screenshot… (Ctrl+Enter sends, Alt+V dictates)"
        }
        rows={typed ? 2 : 5}
        className="mt-1"
      />
      {askMarkup ? (
        <MarkupPrompt
          target={`#${props.item.number}`}
          onAttach={() => void send("attach")}
          onSkip={() => void send("skip")}
        />
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-0.5">
        {typed ? null : (
          <>
            <Tip tip="Bold: wraps the selection in **">
              <button
                type="button"
                aria-label="Bold"
                onClick={() => apply({ wrap: "**" })}
                className={tool}
              >
                <BoldIcon className="size-3.5" />
              </button>
            </Tip>
            <Tip tip="Bulleted list: starts the line with -">
              <button
                type="button"
                aria-label="Bulleted list"
                onClick={() => apply({ line: "- " })}
                className={tool}
              >
                <ListIcon className="size-3.5" />
              </button>
            </Tip>
            <Tip tip="Code: wraps the selection in `">
              <button
                type="button"
                aria-label="Code"
                onClick={() => apply({ wrap: "`" })}
                className={tool}
              >
                <CodeIcon className="size-3.5" />
              </button>
            </Tip>
            <span className="mx-1 h-4 w-px bg-border" />
          </>
        )}
        {speech.available ? (
          <TextFieldSpeechControls speech={speech} disabled={busy} />
        ) : dictation.supported ? (
          <Tip
            tip={
              dictation.listening
                ? "Stop dictating (Alt+V)"
                : `Dictate into this note for #${props.item.number} (Alt+V, the browser's speech; set up Voice in Settings for T3's)`
            }
          >
            <button
              type="button"
              aria-label={dictation.listening ? "Stop dictation" : "Dictate"}
              aria-pressed={dictation.listening}
              onClick={dictation.toggle}
              className={cn(tool, dictation.listening && "bg-destructive/10 text-destructive")}
            >
              <MicIcon className="size-3.5" />
            </button>
          </Tip>
        ) : null}
        <Tip tip="Screenshot the page in the browser on the right into this note">
          <button
            type="button"
            aria-label="Screenshot the browser"
            onClick={screenshot}
            className={tool}
          >
            <CameraIcon className="size-3.5" />
          </button>
        </Tip>
        <Tip
          tip={`Mark up the browser page: draw arrows, boxes and text, then attach it to #${props.item.number}`}
        >
          <button
            type="button"
            aria-label="Mark up the browser"
            onClick={markUp}
            className={cn(tool, "flex items-center gap-1 text-xs")}
          >
            <PenToolIcon className="size-3.5" /> Mark up
          </button>
        </Tip>
        <Tip tip={`Send to #${props.item.number} (Ctrl+Enter)`}>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => void send(undefined, false)}
            disabled={busy || (!text.trim() && pictures.length === 0)}
          >
            <SendIcon /> Send <Kbd className="ms-1">{MOD}↵</Kbd>
          </Button>
        </Tip>
        <Tip
          tip={`${text.trim() || pictures.length > 0 ? "Send this, then" : "Nothing to add:"} ${
            props.item.summary.needsYou ? `hand #${props.item.number} back to the agent and ` : ""
          }${props.next ? `open #${props.next.number} ${props.next.title}` : "close it (nothing else is waiting)"} (Ctrl+Shift+Enter)`}
        >
          <Button size="sm" onClick={() => void send(undefined, true)} disabled={busy}>
            {text.trim() || pictures.length > 0 ? "Send & next" : "Done · next"}
            <ChevronRightIcon />
            <Kbd>{MOD}⇧↵</Kbd>
          </Button>
        </Tip>
      </div>
    </div>
  );
}
