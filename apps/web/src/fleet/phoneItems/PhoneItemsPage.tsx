import { useRouter } from "@tanstack/react-router";
import {
  ChevronLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  MessageSquareIcon,
  SendIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";

import { failToast, PhoneTopBar, useChatPath, useOpenChat, WhereTag } from "../phoneNow/phoneParts";
import { RemindAtComputer } from "../phoneNow/RemindAtComputer";
import { needSource, reminderKey } from "../needs/needsData";
import { MessageAgentSheet, type MessageTarget } from "../phoneRepos/MessageAgentSheet";
import { SteerButton } from "../phoneRepos/PhoneReposPage";
import { SteerSheet, type SteerTarget } from "../phoneRepos/SteerSheet";
import {
  AgentDot,
  ItemStatusSheet,
  sendItemStatus,
  type StatusTarget,
  StatusPill,
} from "../workItems/ItemStatusPicker";
import {
  AGENT_ASKS_ID,
  FOLDED_GROUPS,
  groupItems,
  MUTED_GROUPS,
  nextPickup,
  nothingForYou,
  pickupLabel,
  type WorkItem,
  type WorkMode,
} from "../workItems/workItems";
import {
  changeWorkItems,
  retryWorkItems,
  useWholeItem,
  useWorkItems,
} from "../workItems/workItemsStore";
import { HubLoadState, itemsLoadStatus } from "../workItems/HubLoadState";
import { WorkLineBar } from "../workItems/WorkLineBar";
import { WORK_LINE_FLAG } from "../workItems/workLine";
import { ChatRoleLine } from "../chatRole/ChatRoleSelect";
import { AgentAsksRow, AgentAsksView, useItemsOnMe } from "../workItems/AgentAsksView";
import { type MovePlace, phoneOpenItem, rowMove } from "./phoneItemsData";
import { Tip } from "../TipButton";
import { ItemScreen } from "../itemView/ItemScreen";
import { WriteBox } from "../ticketView/WriteBox";
import { upFromWorkItems } from "../navRules";
import { useReleaseFlag } from "../releaseFlags";
import { useTablet } from "../touch/ipad";
import {
  liveGroups,
  liveTags,
  ONE_STATUS_FLAG,
  shownStatus,
  type LiveTag,
} from "../workItems/liveState";

const MODES: ReadonlyArray<{
  readonly id: WorkMode;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    id: "handson",
    label: "Hands-on",
    hint: "The agent works each item in the chat, one at a time.",
  },
  {
    id: "realtime",
    label: "Realtime",
    hint: "The agent hands items to helpers and stays free for your next note.",
  },
  { id: "later", label: "Later", hint: "Your notes wait until you send them or the daily pickup." },
];

const statusTarget = (threadId: string, item: WorkItem, tag?: LiveTag | null): StatusTarget => ({
  threadId,
  item,
  status: item.status,
  move: item.summary.move,
  hold: item.summary.hold,
  wontDo: item.summary.wontDo,
  toTest: item.summary.toTest,
  shown: shownStatus(tag),
});

/** Where the row's move happens: phone, computer, or both. */
function MoveWhere(props: { readonly where: MovePlace }) {
  if (props.where !== "both") return <WhereTag where={props.where} short />;
  return (
    <span className="flex gap-1">
      <WhereTag where="phone" short />
      <WhereTag where="computer" short />
    </span>
  );
}

/**
 * One item in the list (#50): whose move it is, what Rigo does next and where (phone or
 * computer). Tap it to open the item; its status is changed there, not from the list.
 */
function ItemRow(props: {
  readonly item: WorkItem;
  /** what is really happening on it, as the computer's list shows it. */
  readonly tag?: LiveTag | null | undefined;
  /** #10: the agent's item, greyed like disabled; still opens. */
  readonly muted?: boolean;
  readonly onOpen: () => void;
}) {
  const move = rowMove(props.item);
  const shown = shownStatus(props.tag);
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className={cn(
        "flex min-h-11 w-full cursor-pointer flex-col gap-1 rounded-xl border bg-card px-3 py-2 text-left active:opacity-70",
        props.item.summary.needsYou && "border-l-4 border-l-guest",
        props.muted && "opacity-55 grayscale",
      )}
    >
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm">
          <span className="text-muted-foreground">#{props.item.number}</span> {props.item.title}
        </span>
        <StatusPill
          move={shown?.move ?? props.item.summary.move}
          label={shown?.label}
          wontDo={props.item.summary.wontDo}
          toTest={props.item.summary.toTest}
          changeable={false}
        />
      </span>
      {move.text || move.where ? (
        <span className="flex items-start gap-2">
          {move.text ? (
            <span className="line-clamp-2 min-w-0 flex-1 text-xs text-muted-foreground">
              {move.text}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          {move.where ? <MoveWhere where={move.where} /> : null}
        </span>
      ) : null}
    </button>
  );
}

/**
 * #50: feedback given on the phone goes to the agent right away, even when the list is on Later
 * (Rigo is away from his desk; nothing should wait for the evening pickup).
 */
async function sendFromPhone(threadId: string, itemId: string, body: Record<string, unknown>) {
  await changeWorkItems(threadId, body);
  await changeWorkItems(threadId, { op: "handover", item: itemId }).catch(() => undefined);
}

/** The item as a short brief on the phone: the same screen as the computer's. */
function ItemView(props: {
  readonly threadId: string;
  readonly item: WorkItem;
  /** what is really happening on it, shown on its status pill. */
  readonly tag?: LiveTag | null | undefined;
  readonly app: string | null;
  /** The chat's machine, so a card's localhost link opens there. */
  readonly environmentId: string | null;
  readonly onStatus: (closing: boolean) => void;
  readonly onBack: () => void;
}) {
  const { item, threadId, environmentId } = props;
  const history = useWholeItem(threadId, item);
  // An iPad opens the preview itself: no Remind me at my computer there.
  const tablet = useTablet();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the agent's replies read when the item opens
  useEffect(() => {
    void changeWorkItems(threadId, { op: "seen", item: item.id }).catch(() => undefined);
  }, [threadId, item.id]);
  const shown = shownStatus(props.tag);
  const handBack = () =>
    void changeWorkItems(threadId, { op: "handback", item: item.id })
      .then(() => {
        toastManager.add({ type: "success", title: `#${item.number} is back with the agent` });
        props.onBack();
      })
      .catch(failToast);
  return (
    <ItemScreen
      item={item}
      threadId={threadId}
      environmentId={environmentId}
      app={props.app}
      phone
      history={history}
      onResult={(test, outcome) =>
        void sendFromPhone(threadId, item.id, {
          op: "result",
          item: item.id,
          test,
          outcome,
        }).catch(failToast)
      }
      onSaved={() =>
        changeWorkItems(threadId, { op: "handover", item: item.id }).catch(() => undefined)
      }
      renderUnderAsk={(ask) =>
        ask.card?.kind === "test" && ask.where === "computer" && !tablet ? (
          <div className="mt-2">
            <RemindAtComputer
              reminder={{
                key: reminderKey.check(threadId, item.id, ask.card.id),
                kind: "check",
                threadId,
                itemId: item.id,
                testId: ask.card.id,
                number: item.number,
                title: item.title,
                text: ask.card.text,
                app: props.app,
                chat: null,
                environmentId: null,
              }}
            />
          </div>
        ) : null
      }
      status={
        <button
          type="button"
          aria-label="Change its status"
          onClick={() => props.onStatus(false)}
          className="flex min-h-9 shrink-0 cursor-pointer items-center gap-0.5 rounded-full"
        >
          <StatusPill
            move={shown?.move ?? item.summary.move}
            label={shown?.label}
            wontDo={item.summary.wontDo}
            toTest={item.summary.toTest}
          />
          <ChevronDownIcon aria-hidden className="size-4 text-muted-foreground" />
        </button>
      }
      menu={
        <Menu>
          <MenuTrigger
            render={
              <Button size="icon-sm" variant="ghost" aria-label={`More on #${item.number}`} />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={handBack}>Send back to the agent</MenuItem>
            {item.status === "done" ? (
              <MenuItem
                onClick={() =>
                  void sendItemStatus(
                    { threadId, item },
                    { status: "test" },
                    `#${item.number} reopened`,
                  )
                }
              >
                Reopen
              </MenuItem>
            ) : (
              <MenuItem onClick={() => props.onStatus(true)}>Close</MenuItem>
            )}
          </MenuPopup>
        </Menu>
      }
      box={
        <WriteBox
          label="Message the agent"
          placeholder="Message the agent, or add a screenshot…"
          sendLabel="Send"
          onSend={async (text, images) => {
            await sendFromPhone(threadId, item.id, {
              op: "comment",
              item: item.id,
              kind: images.length > 0 ? "shot" : "note",
              text,
              images,
              keepRaised: true,
            });
            toastManager.add({ type: "success", title: "Sent to the agent" });
          }}
        />
      }
    />
  );
}

function Group(props: {
  readonly label: string;
  readonly count: number;
  readonly folded: boolean;
  readonly muted?: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(!props.folded);
  return (
    <section className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-semibold text-muted-foreground"
      >
        <ChevronRightIcon className={cn("size-4 transition-transform", open && "rotate-90")} />
        {props.muted ? <AgentDot /> : null}
        {props.label} · {props.count}
      </button>
      {open ? <ul className="flex flex-col gap-1.5">{props.children}</ul> : null}
    </section>
  );
}

/**
 * Fleet fork (#8): a chat's Work Items on the phone. The list with each item's status pill and
 * the Hands-on / Realtime / Later switch; each row says the next move and where (#50). An item opens on its
 * card: checks to pass or fail (each marked 📱 or 💻), a note by voice, photo, screenshot or
 * mark-up, Send back to the agent, its status and Close.
 */
export function PhoneItemsPage(props: {
  readonly threadId: string;
  readonly environmentId: string | null;
  /** #94: the item a link named (&item=<number>), opened first. */
  readonly item?: number | null;
}) {
  const { threadId } = props;
  const { items, loaded, app, agent, meta, error, lastOkAt, misses } = useWorkItems(threadId);
  const threads = useVisibleThreadShells();
  const thread = threads.find((entry) => entry.id === threadId);
  const chatTitle = thread?.title ?? null;
  const title = chatTitle ?? "Work Items";
  const router = useRouter();
  const chatPath = useChatPath();
  const openChat = useOpenChat();
  // A link to item 0 opens the chat's Agent asks, as on the computer.
  const [ownOpenId, setOwnOpenId] = useState<string | null>(() =>
    props.item === 0 ? AGENT_ASKS_ID : null,
  );
  // #94: a link's &item= opens that item until the person taps another or goes back.
  const [linked, setLinked] = useState<number | null>(() => props.item ?? null);
  const [status, setStatus] = useState<{ target: StatusTarget; closing: boolean } | null>(null);
  const [message, setMessage] = useState<MessageTarget | null>(null);
  const [steer, setSteer] = useState<SteerTarget | null>(null);
  // #90: the pinned Agent asks entry opens like an item (number 0 in the desktop home's address).
  const asksOpen = ownOpenId === AGENT_ASKS_ID;
  const open = asksOpen ? null : phoneOpenItem(items, ownOpenId, linked);
  const setOpenId = (id: string | null) => {
    setLinked(null);
    setOwnOpenId(id);
  };
  const mode = MODES.find((entry) => entry.id === meta.mode) ?? MODES[0]!;
  // the same status rule as the computer's list: pills and groups by what is happening.
  const oneStatus = useReleaseFlag(ONE_STATUS_FLAG);
  const workLineOn = useReleaseFlag(WORK_LINE_FLAG);
  const [now] = useState(() => new Date());
  const onMe = useItemsOnMe(threadId);
  const tags = oneStatus
    ? liveTags(items, meta.runs ?? null, now, onMe)
    : new Map<string, LiveTag>();
  const groups = oneStatus ? liveGroups(items, tags) : groupItems(items);

  const back = (
    <Tip tip={open || asksOpen ? "All items" : "Back"}>
      <Button
        size="icon-lg"
        variant="ghost"
        aria-label={open || asksOpen ? "All items" : "Back"}
        onClick={() =>
          open || asksOpen
            ? setOpenId(null)
            : upFromWorkItems(router.history, chatPath(threadId, props.environmentId))
        }
      >
        <ChevronLeftIcon />
      </Button>
    </Tip>
  );
  const chatButton = (
    <span className="flex items-center gap-1">
      {app ? (
        <SteerButton compact onClick={() => setSteer({ app, chat: { threadId, name: title } })} />
      ) : null}
      <Tip tip="Open the chat">
        <Button
          size="icon-lg"
          variant="ghost"
          aria-label="Open the chat"
          onClick={() => openChat(threadId, props.environmentId)}
        >
          <MessageSquareIcon />
        </Button>
      </Tip>
    </span>
  );

  // The link's item isn't here, so its list shows instead: a test card's check must not pass on it.
  const missing = loaded && linked !== null && open === null && !asksOpen;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-not-found={missing ? "" : undefined}>
      <PhoneTopBar
        title={
          open ? (
            <span className="text-base font-semibold">
              {needSource({ app, agent, chat: chatTitle }).map((part) => (
                <span key={part} className="text-muted-foreground">
                  {part} ›{" "}
                </span>
              ))}
              #{open.number} {open.title}
            </span>
          ) : asksOpen ? (
            <span className="text-base font-semibold">Me</span>
          ) : (
            title
          )
        }
        detail={open || asksOpen || (app && title.startsWith(app)) ? null : app}
        start={back}
        end={chatButton}
        bordered
      />
      {open ? (
        <ItemView
          key={open.id}
          threadId={threadId}
          item={open}
          tag={tags.get(open.id)}
          app={app}
          environmentId={props.environmentId ?? thread?.environmentId ?? null}
          onBack={() => setOpenId(null)}
          onStatus={(closing) =>
            setStatus({ target: statusTarget(threadId, open, tags.get(open.id)), closing })
          }
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3 pb-24">
          {asksOpen ? (
            <AgentAsksView
              phone
              asks={meta.asks}
              findings={meta.findings}
              threadId={threadId}
              onOpenItem={(number) => {
                const item = items.find((entry) => entry.number === number);
                if (item) setOpenId(item.id);
              }}
              onAnswer={(question, answer) =>
                changeWorkItems(threadId, {
                  op: "answer",
                  item: AGENT_ASKS_ID,
                  question,
                  answer,
                }).then(
                  () => undefined,
                  (error: unknown) => void failToast(error),
                )
              }
            />
          ) : (
            <>
              {/* #16: this chat's role on its repo, changeable here. */}
              {app ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-xs text-muted-foreground">This chat on {app}</span>
                  <ChatRoleLine
                    app={app}
                    threadId={threadId}
                    className="text-xs"
                    selectClassName="h-9 max-w-44 rounded-lg px-2 text-sm"
                  />
                </div>
              ) : null}
              {workLineOn ? (
                <WorkLineBar
                  phone
                  app={app}
                  threadId={threadId}
                  mode={meta.mode}
                  onMode={(next) =>
                    void changeWorkItems(threadId, { op: "mode", mode: next }).catch(failToast)
                  }
                  saved={items.filter((item) => item.unread.length > 0 && !item.handedAt).length}
                  pickup={pickupLabel(nextPickup(meta.laterTime, meta.lastPickupAt, now), now)}
                />
              ) : (
                <div className="flex flex-col gap-1">
                  <div
                    role="radiogroup"
                    aria-label="How the agent works this list"
                    className="grid grid-cols-3 overflow-hidden rounded-xl border text-sm"
                  >
                    {MODES.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        role="radio"
                        aria-checked={meta.mode === entry.id}
                        onClick={() =>
                          meta.mode !== entry.id &&
                          void changeWorkItems(threadId, { op: "mode", mode: entry.id }).catch(
                            failToast,
                          )
                        }
                        className={cn(
                          "min-h-11 cursor-pointer border-r font-medium last:border-r-0",
                          meta.mode === entry.id
                            ? "bg-primary text-primary-foreground"
                            : "bg-card text-muted-foreground",
                        )}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{mode.hint}</p>
                </div>
              )}
              <Button
                size="xl"
                onClick={() => setMessage({ app: app ?? "", name: title, threadId })}
                disabled={!app}
              >
                <SendIcon /> Message the agent
              </Button>
              {loaded ? (
                <AgentAsksRow
                  phone
                  asks={meta.asks}
                  findings={meta.findings}
                  threadId={threadId}
                  active={false}
                  onSelect={() => setOpenId(AGENT_ASKS_ID)}
                />
              ) : null}
              {loaded && items.length === 0 ? (
                <p className="text-sm text-muted-foreground">No Work Items on this chat yet.</p>
              ) : null}
              <HubLoadState
                status={itemsLoadStatus({ loaded, error, lastOkAt, misses })}
                onRetry={() => void retryWorkItems(threadId)}
              />
              {loaded && nothingForYou(items) ? (
                <p className="text-sm text-muted-foreground">{nothingForYou(items)}</p>
              ) : null}
              {groups.map((group) =>
                group.items.length === 0 ? null : (
                  <Group
                    key={group.id}
                    label={group.label}
                    count={group.items.length}
                    folded={FOLDED_GROUPS.has(group.id)}
                    muted={MUTED_GROUPS.has(group.id)}
                  >
                    {group.items.map((item) => (
                      <li key={item.id}>
                        <ItemRow
                          item={item}
                          tag={tags.get(item.id)}
                          muted={MUTED_GROUPS.has(group.id)}
                          onOpen={() => setOpenId(item.id)}
                        />
                      </li>
                    ))}
                  </Group>
                ),
              )}
            </>
          )}
        </div>
      )}
      <ItemStatusSheet
        target={status?.target ?? null}
        closing={status?.closing ?? false}
        onClose={() => setStatus(null)}
      />
      <MessageAgentSheet target={message} onClose={() => setMessage(null)} />
      <SteerSheet target={steer} onClose={() => setSteer(null)} />
    </div>
  );
}
