import { useRouter } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckBigIcon,
  MessageSquareIcon,
  MicIcon,
  SendIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "~/components/ui/button";
import { useSidebar } from "~/components/ui/sidebar";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";

import {
  failToast,
  PhoneTopBar,
  useAtComputer,
  useOpenChat,
  WhereTag,
} from "../phoneNow/phoneParts";
import { usePhonePictures } from "../phoneNow/phonePictures";
import { RemindAtComputer } from "../phoneNow/RemindAtComputer";
import { reminderKey } from "../needs/needsData";
import { MessageAgentSheet, type MessageTarget } from "../phoneRepos/MessageAgentSheet";
import { SteerButton } from "../phoneRepos/PhoneReposPage";
import { SteerSheet, type SteerTarget } from "../phoneRepos/SteerSheet";
import { useDictation } from "../workItems/dictation";
import { ForYouBox } from "../workItems/ForYouBox";
import { Linked } from "../workItems/LinkedText";
import {
  AgentDot,
  ItemStatusSheet,
  sendItemStatus,
  type StatusTarget,
  StatusPill,
} from "../workItems/ItemStatusPicker";
import {
  FOLDED_GROUPS,
  groupItems,
  MUTED_GROUPS,
  nothingForYou,
  imageUrl,
  type WorkItem,
  type WorkMode,
} from "../workItems/workItems";
import { changeWorkItems, useWorkItems } from "../workItems/workItemsStore";
import { ChatRoleLine } from "../chatRole/ChatRoleSelect";
import { itemChecks, type PhoneCheck, rowLine } from "./phoneItemsData";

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

const statusTarget = (threadId: string, item: WorkItem): StatusTarget => ({
  threadId,
  item,
  status: item.status,
  move: item.summary.move,
  hold: item.summary.hold,
  wontDo: item.summary.wontDo,
});

/** A long press (half a second, finger still) runs `onLong`; a tap runs `onTap`. */
function useLongPress(onLong: () => void, onTap: () => void) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onPointerDown: (event: React.PointerEvent) => {
      fired.current = false;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(15);
        onLong();
      }, 500);
    },
    onPointerMove: (event: React.PointerEvent) => {
      const from = start.current;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
    onClick: () => {
      if (!fired.current) onTap();
    },
  };
}

function ItemRow(props: {
  readonly item: WorkItem;
  /** #10: the agent's item, greyed like disabled; still opens. */
  readonly muted?: boolean;
  readonly onOpen: () => void;
  readonly onPark: () => void;
}) {
  const press = useLongPress(props.onPark, props.onOpen);
  const line = rowLine(props.item);
  return (
    <div
      className={cn(
        "flex min-h-11 w-full items-center gap-1 rounded-xl border bg-card ps-3 pe-1",
        props.item.summary.needsYou && "border-l-4 border-l-guest",
        props.muted && "opacity-55 grayscale",
      )}
    >
      <button
        type="button"
        {...press}
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 py-2 text-left select-none active:opacity-70"
      >
        <span className="text-sm">
          <span className="text-muted-foreground">#{props.item.number}</span> {props.item.title}
        </span>
        {line ? <span className="line-clamp-2 text-xs text-muted-foreground">{line}</span> : null}
      </button>
      {/* The status is its own button: tap it to change the status or close the item. */}
      <button
        type="button"
        aria-label={`Status of #${props.item.number}: change it`}
        onClick={props.onPark}
        className="flex min-h-11 shrink-0 cursor-pointer items-center gap-0.5 rounded-full px-1"
      >
        <StatusPill
          move={props.item.summary.move}
          wontDo={props.item.summary.wontDo}
          changeable={false}
        />
        <ChevronDownIcon aria-hidden className="size-4 text-muted-foreground" />
      </button>
    </div>
  );
}

/** A note with dictation and pictures; `onSend` gets the text and the uploaded picture ids. */
function NoteBox(props: {
  readonly placeholder: string;
  readonly sendLabel: string;
  readonly required?: boolean;
  readonly onSend: (text: string, images: ReadonlyArray<string>) => Promise<void>;
  readonly onCancel?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const pictures = usePhonePictures();
  const dictation = useDictation((spoken) =>
    setText((current) => (current ? `${current} ${spoken}` : spoken)),
  );
  const empty = !text.trim() && pictures.ids.length === 0;
  const send = async () => {
    if (pictures.uploading || (props.required !== false && empty)) return;
    dictation.stop();
    setBusy(true);
    try {
      await props.onSend(text.trim(), pictures.ids);
      setText("");
      pictures.clear();
    } catch (error) {
      failToast(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-1.5">
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={props.placeholder}
          aria-label={props.placeholder}
          className="min-h-11 flex-1"
        />
        {dictation.supported ? (
          <Button
            type="button"
            size="icon-xl"
            variant={dictation.listening ? "destructive" : "outline"}
            aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
            onClick={dictation.toggle}
          >
            <MicIcon />
          </Button>
        ) : null}
      </div>
      {pictures.buttons}
      {pictures.thumbnails}
      {pictures.markup ? createPortal(pictures.markup, document.body) : null}
      <div className="flex gap-2">
        {props.onCancel ? (
          <Button size="xl" variant="outline" className="flex-1" onClick={props.onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button
          size="xl"
          className="flex-1"
          disabled={busy || pictures.uploading || (props.required !== false && empty)}
          onClick={() => void send()}
        >
          <SendIcon /> {props.sendLabel}
        </Button>
      </div>
    </div>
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

function CheckCard(props: {
  readonly threadId: string;
  readonly item: WorkItem;
  readonly app: string | null;
  readonly check: PhoneCheck;
}) {
  const { check } = props;
  const [failing, setFailing] = useState(false);
  const [busy, setBusy] = useState(false);
  const result = async (
    outcome: "pass" | "fail",
    text = "",
    images: ReadonlyArray<string> = [],
  ) => {
    setBusy(true);
    try {
      await sendFromPhone(props.threadId, props.item.id, {
        op: "result",
        test: check.test.id,
        outcome,
        ...(text ? { text } : {}),
        ...(images.length > 0 ? { images } : {}),
      });
      setFailing(false);
    } finally {
      setBusy(false);
    }
  };
  // On the desktop every check can be run here: no tag, no greying, no reminder.
  const atComputer = useAtComputer();
  const computer = !atComputer && check.where === "computer";
  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-3",
        computer && check.outcome === null && "bg-muted/50",
      )}
    >
      <div className="flex items-start gap-2">
        <span className={cn("min-w-0 flex-1 text-sm", computer && "text-muted-foreground")}>
          <Linked text={check.test.text} />
          {check.test.pass ? (
            <span className="mt-1 block text-xs text-muted-foreground">
              Passing: <Linked text={check.test.pass} />
            </span>
          ) : null}
        </span>
        {atComputer ? null : <WhereTag where={check.where} short />}
      </div>
      {check.outcome ? (
        <span
          className={cn(
            "self-start rounded-full px-2 text-xs leading-6 font-semibold",
            check.outcome === "pass"
              ? "bg-success/15 text-success-foreground"
              : "bg-destructive/12 text-destructive",
          )}
        >
          {check.outcome === "pass" ? "Passed" : "Failed"}
        </span>
      ) : failing ? (
        <NoteBox
          placeholder="What went wrong?"
          sendLabel="Fail it"
          onSend={(text, images) => result("fail", text, images)}
          onCancel={() => setFailing(false)}
        />
      ) : (
        <>
          {computer ? (
            <>
              <p className="text-xs text-muted-foreground">
                Needs the app on a computer. You can still pass or fail it if you already know.
              </p>
              <RemindAtComputer
                reminder={{
                  key: reminderKey.check(props.threadId, props.item.id, check.test.id),
                  kind: "check",
                  threadId: props.threadId,
                  itemId: props.item.id,
                  testId: check.test.id,
                  number: props.item.number,
                  title: props.item.title,
                  text: check.test.text,
                  app: props.app,
                  chat: null,
                  environmentId: null,
                }}
              />
            </>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Button
              size="xl"
              variant="outline"
              disabled={busy}
              onClick={() => void result("pass").catch(failToast)}
            >
              <CheckIcon /> Pass
            </Button>
            <Button
              size="xl"
              variant="destructive-outline"
              disabled={busy}
              onClick={() => setFailing(true)}
            >
              <XIcon /> Fail
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

function ItemView(props: {
  readonly threadId: string;
  readonly item: WorkItem;
  readonly app: string | null;
  readonly onStatus: (closing: boolean) => void;
  readonly onBack: () => void;
}) {
  const { item, threadId } = props;
  const checks = itemChecks(item);
  // Opening the item reads the agent's replies, as on the computer.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the agent's replies read when the item opens
  useEffect(() => {
    void changeWorkItems(threadId, { op: "seen", item: item.id }).catch(() => undefined);
  }, [threadId, item.id]);
  const notes = item.comments.filter(
    (comment) => comment.kind !== "test" && comment.kind !== "result" && comment.text,
  );
  // #9: open checks stay in view; tested ones and the notes fold under History.
  const openChecks = checks.filter((check) => check.outcome === null);
  const doneChecks = checks.filter((check) => check.outcome !== null);
  const [historyOpen, setHistoryOpen] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">
          <span className="text-muted-foreground">#{item.number}</span> {item.title}
        </h2>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-2 py-1.5">
          <span className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
            Status
          </span>
          <button
            type="button"
            aria-label="Change its status"
            onClick={() => props.onStatus(false)}
            className="flex min-h-11 cursor-pointer items-center gap-0.5 rounded-full"
          >
            <StatusPill move={item.summary.move} wontDo={item.summary.wontDo} size="touch" />
            <ChevronDownIcon aria-hidden className="size-4 text-muted-foreground" />
          </button>
          <span className="flex-1" />
          {item.status === "done" ? (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() =>
                void changeWorkItems(threadId, { op: "status", item: item.id, status: "test" })
                  .then(() =>
                    toastManager.add({ type: "success", title: `#${item.number} reopened` }),
                  )
                  .catch(failToast)
              }
            >
              Reopen
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => props.onStatus(true)}
            >
              Close
            </Button>
          )}
        </div>
        {item.summary.wontDo ? (
          <p className="text-sm text-muted-foreground">Won't do: {item.summary.wontDo}</p>
        ) : null}
        {item.block ? (
          <p className="rounded-lg bg-warning/12 p-2 text-sm">
            Raised: <Linked text={item.block.text} />
          </p>
        ) : item.progress ? (
          <p className="text-sm text-muted-foreground">
            <Linked text={item.progress.text} />
          </p>
        ) : null}
        <ForYouBox key={item.id} item={item} touch />
        {item.details ? (
          <p className="text-sm whitespace-pre-wrap">
            <Linked text={item.details} />
          </p>
        ) : null}
        {item.images.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {item.images.map((id) => (
              <a key={id} href={imageUrl(id)} target="_blank" rel="noreferrer">
                <img src={imageUrl(id)} alt="" className="size-20 rounded-lg border object-cover" />
              </a>
            ))}
          </div>
        ) : null}
      </div>
      {openChecks.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-muted-foreground uppercase">Checks</h3>
          <ul className="flex flex-col gap-2">
            {openChecks.map((check) => (
              <CheckCard
                key={check.test.id}
                threadId={threadId}
                item={item}
                app={props.app}
                check={check}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {notes.length + doneChecks.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((value) => !value)}
            className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-semibold text-muted-foreground uppercase"
          >
            <ChevronRightIcon
              className={cn("size-4 transition-transform", historyOpen && "rotate-90")}
            />
            History ({notes.length + doneChecks.length})
          </button>
          {historyOpen ? (
            <>
              {doneChecks.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {doneChecks.map((check) => (
                    <CheckCard
                      key={check.test.id}
                      threadId={threadId}
                      item={item}
                      app={props.app}
                      check={check}
                    />
                  ))}
                </ul>
              ) : null}
              {notes.toReversed().map((comment) => (
                <p key={comment.id} className="rounded-lg border bg-card p-2 text-sm">
                  <span className="text-xs text-muted-foreground">
                    {comment.by === "agent" ? "Agent" : "You"}:{" "}
                  </span>
                  <Linked text={comment.text} />
                </p>
              ))}
            </>
          ) : null}
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-muted-foreground uppercase">Add a note</h3>
        <NoteBox
          placeholder="Say, type, or add a screenshot"
          sendLabel="Add note"
          onSend={async (text, images) => {
            await sendFromPhone(threadId, item.id, {
              op: "comment",
              item: item.id,
              kind: images.length > 0 ? "shot" : "note",
              text,
              images,
            });
          }}
        />
      </section>
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="xl"
          variant="outline"
          onClick={() =>
            void changeWorkItems(threadId, { op: "handback", item: item.id })
              .then(() => {
                toastManager.add({
                  type: "success",
                  title: `#${item.number} is back with the agent`,
                });
                props.onBack();
              })
              .catch(failToast)
          }
        >
          <Undo2Icon /> Back to agent
        </Button>
        {item.status === "done" ? (
          <Button
            size="xl"
            variant="outline"
            onClick={() =>
              void sendItemStatus(
                { threadId, item },
                { status: "test" },
                `#${item.number} reopened`,
              )
            }
          >
            <Undo2Icon /> Reopen
          </Button>
        ) : (
          <Button size="xl" variant="outline" onClick={() => props.onStatus(true)}>
            <CircleCheckBigIcon /> Close
          </Button>
        )}
      </div>
    </div>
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
 * the Hands-on / Realtime / Later switch; long-press an item to park it. An item opens on its
 * card: checks to pass or fail (each marked 📱 or 💻), a note by voice, photo, screenshot or
 * mark-up, Back to agent, its status and Close.
 */
export function PhoneItemsPage(props: {
  readonly threadId: string;
  readonly environmentId: string | null;
  /**
   * #11 pass 3: drawn in the desktop home's right-hand area. The open item is the home's (it is in
   * the address), and Back closes the panel instead of leaving the page.
   */
  readonly embedded?: {
    readonly item: number | null;
    readonly onItem: (number: number | null) => void;
    readonly onClose: () => void;
  };
}) {
  const { threadId, embedded } = props;
  const { isMobile } = useSidebar();
  const { items, loaded, app, meta } = useWorkItems(threadId);
  const threads = useVisibleThreadShells();
  const title = threads.find((thread) => thread.id === threadId)?.title ?? "Work Items";
  const router = useRouter();
  const openChat = useOpenChat();
  const [ownOpenId, setOwnOpenId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ target: StatusTarget; closing: boolean } | null>(null);
  const [message, setMessage] = useState<MessageTarget | null>(null);
  const [steer, setSteer] = useState<SteerTarget | null>(null);
  const open =
    (embedded
      ? items.find((item) => item.number === embedded.item)
      : items.find((item) => item.id === ownOpenId)) ?? null;
  const setOpenId = (id: string | null) => {
    if (!embedded) return setOwnOpenId(id);
    embedded.onItem(items.find((item) => item.id === id)?.number ?? null);
  };
  const mode = MODES.find((entry) => entry.id === meta.mode) ?? MODES[0]!;

  const back = (
    <Button
      size="icon-lg"
      variant="ghost"
      aria-label={open ? "All items" : embedded ? "Close" : "Back"}
      onClick={() =>
        open ? setOpenId(null) : embedded ? embedded.onClose() : router.history.back()
      }
    >
      <ChevronLeftIcon />
    </Button>
  );
  const chatButton = (
    <span className="flex items-center gap-1">
      {app ? (
        <SteerButton compact onClick={() => setSteer({ app, chat: { threadId, name: title } })} />
      ) : null}
      <Button
        size="icon-lg"
        variant="ghost"
        aria-label="Open the chat"
        onClick={() => openChat(threadId, props.environmentId)}
      >
        <MessageSquareIcon />
      </Button>
    </span>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PhoneTopBar
        title={open ? `#${open.number}` : title}
        detail={open || (app && title.startsWith(app)) ? null : app}
        start={back}
        end={chatButton}
        bordered
        noSidebar={!embedded && isMobile}
      />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3",
          embedded ? "pb-8 *:mx-auto *:w-full *:max-w-3xl" : "pb-24",
        )}
      >
        {open ? (
          <ItemView
            key={open.id}
            threadId={threadId}
            item={open}
            app={app}
            onBack={() => setOpenId(null)}
            onStatus={(closing) => setStatus({ target: statusTarget(threadId, open), closing })}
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
            <Button
              size="xl"
              onClick={() => setMessage({ app: app ?? "", name: title, threadId })}
              disabled={!app}
            >
              <SendIcon /> Message the agent
            </Button>
            {loaded && items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No Work Items on this chat yet.</p>
            ) : null}
            {!loaded ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
            {loaded && nothingForYou(items) ? (
              <p className="text-sm text-muted-foreground">{nothingForYou(items)}</p>
            ) : null}
            {groupItems(items).map((group) =>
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
                        muted={MUTED_GROUPS.has(group.id)}
                        onOpen={() => setOpenId(item.id)}
                        onPark={() =>
                          setStatus({ target: statusTarget(threadId, item), closing: false })
                        }
                      />
                    </li>
                  ))}
                </Group>
              ),
            )}
            {items.length > 0 ? (
              <p className="text-center text-xs text-muted-foreground">
                Tap an item's status to change it or close it.
              </p>
            ) : null}
          </>
        )}
      </div>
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
