import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { closestCenter, DndContext, type DragEndEvent, PointerSensor } from "@dnd-kit/core";
import { useSensor, useSensors } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as Schema from "effect/Schema";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  GripVerticalIcon,
  PinOffIcon,
  TicketIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

import { useOpenItem } from "../desktopHome/desktopParts";
import { reviewGroups, useReviewRows } from "../reviewQueue/reviewQueueData";
import type { UrgentRow } from "../phoneNow/phoneNowData";
import { type PinnedThreadRef, usePinnedChats } from "./pinnedChats";
import { compactNeed, type NeedIcon, pinContext } from "./sidebarViews.logic";
import { fleetChatOf, useHubSidebar } from "./fleetSidebarData";
import { useReleaseFlag } from "../releaseFlags";

const SidebarView = Schema.Literals(["needs", "pinned", "repos"]);
export type SidebarView = typeof SidebarView.Type;

/** The view the computer's column and the phone's drawer show; one remembered choice for both. */
export function useSidebarView() {
  return useLocalStorage<SidebarView, SidebarView>("t3-fleet:sidebar-view-3", "needs", SidebarView);
}

const VIEWS: ReadonlyArray<{ readonly id: SidebarView; readonly label: string }> = [
  { id: "needs", label: "Me" },
  { id: "pinned", label: "Pinned" },
  { id: "repos", label: "Repos" },
];

export function SidebarViewSwitch(props: {
  readonly view: SidebarView;
  readonly onChange: (view: SidebarView) => void;
  readonly needsCount: number;
  readonly className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label="Sidebar view"
      className={cn("flex gap-0.5 rounded-lg bg-muted/70 p-0.5", props.className)}
    >
      {VIEWS.map((view) => (
        <button
          key={view.id}
          type="button"
          role="tab"
          aria-selected={props.view === view.id}
          onClick={() => props.onChange(view.id)}
          className={cn(
            "flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors in-data-[fleet-touch]:min-h-10 in-data-[fleet-touch]:text-sm",
            props.view === view.id
              ? "bg-background text-foreground shadow-xs dark:in-data-[fleet-touch]:bg-foreground/12"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {view.label}
          {view.id === "needs" && props.needsCount > 0 ? (
            <span className="rounded-full bg-warning/20 px-1.5 text-3xs leading-4 font-semibold text-warning-foreground in-data-[fleet-touch]:text-2xs in-data-[fleet-touch]:leading-5">
              {props.needsCount}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** Where a chat stands, as one dot: working, waiting on you, failed, finished or quiet. */
function statusDot(status: string | undefined, unread = false): string {
  if (status === "working" || status === "preparing") return "bg-info";
  if (status === "approval" || status === "input" || status === "request") return "bg-warning";
  if (status === "failed" || status === "limited") return "bg-destructive";
  if (unread) return "bg-success";
  return "bg-muted-foreground/40";
}

const statusWord = (status: string | undefined, unread: boolean): string => {
  if (status === "working" || status === "preparing") return "working";
  if (status === "approval") return "needs your approval";
  if (status === "input" || status === "request") return "asks you";
  if (status === "failed" || status === "limited") return "failed";
  if (unread) return "finished, not opened";
  return "quiet";
};

export interface PinnedChatInfo {
  readonly thread: EnvironmentThreadShell;
  readonly status: string;
  readonly unread: boolean;
}

const PIN_CONTEXT_FLAG = "96b487c75e3c";

const pinKey = (ref: PinnedThreadRef) =>
  scopedThreadKey(scopeThreadRef(ref.environmentId as never, ref.threadId as never));

/**
 * The Pinned view: the chats you pinned, in your order (drag to sort), each with its status dot.
 * `chats` maps a scoped thread key to the chat as the sidebar knows it.
 */
export function PinnedList(props: {
  readonly chats: ReadonlyMap<string, PinnedChatInfo>;
  readonly activeKey?: string | null;
  readonly onOpen: (ref: PinnedThreadRef) => void;
}) {
  const { pins, reorder, unpin } = usePinnedChats();
  // Each pinned chat says which repo it's in and what kind of chat it is, under its name.
  const showContext = useReleaseFlag(PIN_CONTEXT_FLAG);
  const hub = useHubSidebar();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const ids = pins.map(pinKey);
  const onDragEnd = (event: DragEndEvent) => {
    const from = ids.indexOf(String(event.active.id));
    const to = event.over ? ids.indexOf(String(event.over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    const next = [...pins];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    void reorder(next).catch(() => undefined);
  };
  if (pins.length === 0)
    return (
      <p className="px-2 py-6 text-center text-xs text-muted-foreground">
        No pinned chats yet. Pin one from a card's preview or a chat's right-click menu.
      </p>
    );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul aria-label="Pinned chats" className="flex flex-col gap-px">
          {pins.map((pin, index) => (
            <PinnedRow
              key={ids[index]}
              id={ids[index]!}
              info={props.chats.get(ids[index]!) ?? null}
              context={
                showContext ? pinContext(fleetChatOf(hub, pin.environmentId, pin.threadId)) : null
              }
              active={props.activeKey === ids[index]}
              onOpen={() => props.onOpen(pin)}
              onUnpin={() => void unpin(pin).catch(() => undefined)}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function PinnedRow(props: {
  readonly id: string;
  readonly info: PinnedChatInfo | null;
  readonly context: string | null;
  readonly active: boolean;
  readonly onOpen: () => void;
  readonly onUnpin: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.id,
  });
  const { info } = props;
  const word = info ? statusWord(info.status, info.unread) : "not on a machine you can reach";
  const title = info?.thread.title || "Chat";
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-1 rounded-md hover:bg-muted/60",
        props.active && "bg-accent",
        isDragging && "relative z-10 bg-background shadow-sm",
      )}
    >
      <button
        type="button"
        aria-label={`Drag ${title} to sort`}
        className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/60 hover:text-foreground in-data-[fleet-touch]:size-10"
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-3" />
      </button>
      <button
        type="button"
        onClick={props.onOpen}
        disabled={!info}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 text-left text-sm disabled:cursor-default disabled:text-muted-foreground in-data-[fleet-touch]:min-h-12"
      >
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", statusDot(info?.status, info?.unread))}
        />
        {props.context ? (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{title}</span>
            <span className="text-2xs text-muted-foreground">
              {props.context} · {word}
            </span>
          </span>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <span className="shrink-0 text-2xs text-muted-foreground">{word}</span>
          </>
        )}
      </button>
      <button
        type="button"
        aria-label={`Unpin ${title}`}
        onClick={props.onUnpin}
        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground max-md:opacity-100 in-data-[fleet-touch]:size-10"
      >
        <PinOffIcon className="size-3" />
      </button>
    </li>
  );
}

/** For your review: one line per chat with test cards or marks waiting, and how many. */
export function ReviewLines(props: { readonly onOpen?: () => void }) {
  const groups = reviewGroups(useReviewRows());
  const openItem = useOpenItem();
  if (groups.length === 0) return null;
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        For your review
      </h3>
      <ul className="flex flex-col">
        {groups.map((group) => (
          <li key={group.threadId}>
            <SharedTooltipTrigger
              side="right"
              label={
                <span className="whitespace-pre-line">
                  {group.rows.map((row) => `#${row.item.number} ${row.item.title}`).join("\n")}
                </span>
              }
              render={
                <button
                  type="button"
                  onClick={() => {
                    props.onOpen?.();
                    openItem(group, group.rows[0]!.item.number);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted/60 in-data-[fleet-touch]:min-h-11"
                />
              }
            >
              <span className="min-w-0 flex-1 truncate">
                {group.chat ?? group.app ?? "A chat"}
                {group.chat && group.app ? (
                  <span className="text-xs text-muted-foreground"> · {group.app}</span>
                ) : null}
              </span>
              <span className="shrink-0 rounded-full bg-info/15 px-1.5 text-2xs leading-4 font-semibold text-info-foreground">
                {group.rows.length}
              </span>
            </SharedTooltipTrigger>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Agents working N": a small meter; click to see who (the list the caller gives). */
export function AgentsWorkingMeter(props: {
  readonly count: number;
  readonly children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Agents working: ${props.count}. Show who`}
        render={
          <button
            type="button"
            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground in-data-[fleet-touch]:min-h-11 in-data-[fleet-touch]:text-sm"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-info" />
            Agents working
            <span className="rounded-full bg-muted px-1.5 font-semibold text-foreground tabular-nums">
              {props.count}
            </span>
          </button>
        }
      />
      <PopoverPopup align="start" width="lg">
        <div className="max-h-[min(28rem,calc(var(--available-height,100dvh)-1rem))] overflow-y-auto">
          {props.children}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

const NEED_ICONS: Record<NeedIcon, typeof CircleHelpIcon> = {
  question: CircleHelpIcon,
  approval: CircleCheckIcon,
  problem: CircleAlertIcon,
  ticket: TicketIcon,
};

/** Needs you as one line per row: an icon and a short title; the words are in the hover text. */
export function NeedIconRows(props: {
  readonly rows: ReadonlyArray<{ readonly key: string; readonly row: UrgentRow }>;
  readonly openKey: string | null;
  readonly onOpen: (key: string) => void;
  /** Draw nothing with no rows (a group that only has test cards). */
  readonly hideEmpty?: boolean;
}) {
  if (props.rows.length === 0)
    return props.hideEmpty ? null : (
      <p className="px-2 py-1 text-xs text-muted-foreground">Nothing needs you right now.</p>
    );
  return (
    <ul className="flex flex-col">
      {props.rows.map(({ key, row }) => {
        const view = compactNeed(row);
        const Icon = NEED_ICONS[view.icon];
        return (
          <li key={key}>
            <SharedTooltipTrigger
              side="right"
              label={
                <span className="whitespace-pre-line">
                  {[view.title, view.hover].filter(Boolean).join("\n")}
                </span>
              }
              render={
                <button
                  type="button"
                  aria-current={props.openKey === key ? "true" : undefined}
                  onClick={() => props.onOpen(key)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted/60 in-data-[fleet-touch]:min-h-12",
                    props.openKey === key && "bg-accent",
                  )}
                />
              }
            >
              <Icon
                aria-label={view.icon}
                className={cn("size-3.5 shrink-0", view.red ? "text-destructive" : "text-warning")}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{view.title}</span>
                {/* A finger has no hover: on the phone the hover words are a muted second line. */}
                {view.hover ? (
                  <span className="hidden truncate text-xs text-muted-foreground in-data-[fleet-touch]:block">
                    {view.hover.replaceAll("\n", " · ")}
                  </span>
                ) : null}
              </span>
            </SharedTooltipTrigger>
          </li>
        );
      })}
    </ul>
  );
}
