import { useRouter } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckBigIcon,
  EllipsisIcon,
  MessageSquareIcon,
  MicIcon,
  SendIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";

import {
  failToast,
  PhoneTopBar,
  useAtComputer,
  useChatPath,
  useOpenChat,
  WhereTag,
} from "../phoneNow/phoneParts";
import { usePhonePictures } from "../phoneNow/phonePictures";
import { RemindAtComputer } from "../phoneNow/RemindAtComputer";
import { needSource, reminderKey } from "../needs/needsData";
import { MessageAgentSheet, type MessageTarget } from "../phoneRepos/MessageAgentSheet";
import { SteerButton } from "../phoneRepos/PhoneReposPage";
import { SteerSheet, type SteerTarget } from "../phoneRepos/SteerSheet";
import { useDictation } from "../workItems/dictation";
import { CardScreen, EXACT_SCREEN_FLAG } from "../workItems/CardScreen";
import { ForYouBox } from "../workItems/ForYouBox";
import { Linked, RichText } from "../workItems/LinkedText";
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
  nothingForYou,
  imageUrl,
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
import { ChatRoleLine } from "../chatRole/ChatRoleSelect";
import { AgentAsksRow, AgentAsksView } from "../workItems/AgentAsksView";
import {
  itemChecks,
  type MovePlace,
  type PhoneCheck,
  phoneOpenItem,
  rowMove,
} from "./phoneItemsData";
import { Tip } from "../TipButton";
import { ItemScreen } from "../itemView/ItemScreen";
import { ITEM_SCREEN_FLAG } from "../itemView/itemScreen.logic";
import { settle } from "../settle";
import { WriteBox } from "../ticketView/WriteBox";
import { upFromWorkItems } from "../navRules";
import { useReleaseFlag } from "../releaseFlags";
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
    await settle(
      async () => {
        try {
          await props.onSend(text.trim(), pictures.ids);
          setText("");
          pictures.clear();
        } catch (error) {
          failToast(error);
        }
      },
      () => {
        setBusy(false);
      },
    );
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
          <Tip tip={dictation.listening ? "Stop dictating" : "Dictate"}>
            <Button
              type="button"
              size="icon-xl"
              variant={dictation.listening ? "destructive" : "outline"}
              aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
              onClick={dictation.toggle}
            >
              <MicIcon />
            </Button>
          </Tip>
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
  readonly environmentId: string | null;
}) {
  const { check } = props;
  const exactScreen = useReleaseFlag(EXACT_SCREEN_FLAG);
  const [failing, setFailing] = useState(false);
  const [busy, setBusy] = useState(false);
  const result = async (
    outcome: "pass" | "fail",
    text = "",
    images: ReadonlyArray<string> = [],
  ) => {
    setBusy(true);
    await settle(
      async () => {
        await sendFromPhone(props.threadId, props.item.id, {
          op: "result",
          test: check.test.id,
          outcome,
          ...(text ? { text } : {}),
          ...(images.length > 0 ? { images } : {}),
        });
        setFailing(false);
      },
      () => {
        setBusy(false);
      },
    );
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
        <div className={cn("min-w-0 flex-1 text-sm", computer && "text-muted-foreground")}>
          <RichText text={check.test.text} className="[&>p:first-child]:font-semibold" />
          {check.test.pass ? (
            <div className="mt-1 text-xs text-muted-foreground">
              <span className="font-medium">Passing:</span>
              <RichText text={check.test.pass} />
            </div>
          ) : null}
          {check.test.build ? (
            <span className="mt-1 block text-xs text-muted-foreground">
              Build {check.test.build.slice(0, 7)}
            </span>
          ) : null}
        </div>
        {atComputer ? null : <WhereTag where={check.where} short />}
      </div>
      {exactScreen ? (
        <CardScreen
          link={check.test.preview}
          images={check.test.images}
          checkedAt={check.test.checkedAt ?? null}
          unchecked={check.test.unchecked ?? null}
          live={check.test.live === true}
          environmentId={props.environmentId}
          large
        />
      ) : null}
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

/** The item as a short brief on the phone: the same screen as the computer's. */
function BriefItemView(props: Parameters<typeof ItemView>[0]) {
  const { item, threadId, environmentId } = props;
  const history = useWholeItem(threadId, item);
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
        ask.card?.kind === "test" && ask.where === "computer" ? (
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
  const { item, threadId } = props;
  // A finished item from the lean list loads its history once opened.
  useWholeItem(threadId, item);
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
            <StatusPill
              move={shownStatus(props.tag)?.move ?? item.summary.move}
              label={shownStatus(props.tag)?.label}
              wontDo={item.summary.wontDo}
              toTest={item.summary.toTest}
              size="touch"
            />
            <ChevronDownIcon aria-hidden className="size-4 text-muted-foreground" />
          </button>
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
        {item.details ? <RichText text={item.details} className="text-sm" /> : null}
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
                environmentId={props.environmentId}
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
                      environmentId={props.environmentId}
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
          aria-describedby={`handback-${item.id}`}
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
          <Undo2Icon /> Send back to the agent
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
        <p id={`handback-${item.id}`} className="text-xs text-muted-foreground">
          The agent picks it up with your notes and results; checks you didn't test wait.
        </p>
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
  const [now] = useState(() => new Date());
  const tags = oneStatus ? liveTags(items, meta.runs ?? null, now) : new Map<string, LiveTag>();
  const brief = useReleaseFlag(ITEM_SCREEN_FLAG);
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
            <span className="text-base font-semibold">Agent asks</span>
          ) : (
            title
          )
        }
        detail={open || asksOpen || (app && title.startsWith(app)) ? null : app}
        start={back}
        end={chatButton}
        bordered
      />
      {open && brief ? (
        <BriefItemView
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
          ) : open ? (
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
              {loaded ? (
                <AgentAsksRow
                  phone
                  asks={meta.asks}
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
