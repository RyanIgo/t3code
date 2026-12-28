import { useRouter } from "@tanstack/react-router";
import {
  CheckIcon,
  ExternalLinkIcon,
  ListPlusIcon,
  MicIcon,
  PencilIcon,
  PlusIcon,
  SendIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { SheetFrame } from "../phoneNow/NeedSheet";
import { PanelTitle } from "../phoneNow/panelTitle";
import { type PhoneNow, usePhoneNow } from "../phoneNow/phoneNowData";
import { useOpenChat } from "../phoneNow/phoneParts";
import { useDictation } from "../workItems/dictation";
import { type ItemsMeta, nextPickup, pickupLabel, type WorkItem } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import { chatWhere } from "./chatPresence";
import { type RepoPage, startAgentLink, useRepoPage } from "./phoneReposData";
import {
  chipLabel,
  chipThread,
  DELIVERY_LABEL,
  LANE_LABEL,
  readSteer,
  type SteerChat,
  type SteerChip,
  type SteerContext,
  type SteerDelivery,
  type SteerLane,
  sendable,
  shortName,
  steerContext,
} from "./steer";
import { type SteerMode, sendSteer } from "./steerSend";
import { Tip } from "../TipButton";
import { settle } from "../settle";
import { Field } from "../formParts";
import { useScreenNow } from "../useScreenNow";
import { useReleaseFlag } from "../releaseFlags";
import { WORK_LINE_FLAG } from "../workItems/workLine";

/** What Steer steers: a whole repo, or one of its chats. */
export interface SteerTarget {
  readonly app: string;
  readonly chat: { readonly threadId: string; readonly name: string } | null;
  /** Words already said (the desktop home's Steer box, #11). */
  readonly text?: string;
}

/**
 * Fleet fork (#8 stage B): Steer, one box for a repo or a chat. Say or type it once; it shows what
 * it understood as chips to untick or edit (lane moves, parks, answers, messages), then Send now
 * (Realtime) or save for the chat's daily pickup (Later). Opened from 🎙 Steer on a repo card, a
 * repo page or a chat's Work Items.
 */
export function SteerSheet(props: {
  readonly target: SteerTarget | null;
  readonly onClose: () => void;
  /** The desktop home (#11) opens it as a side panel; the phone, from the bottom. */
  readonly side?: "bottom" | "right";
}) {
  const body = useRef<HTMLDivElement>(null);
  const { target } = props;
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup
        side={props.side ?? "bottom"}
        showCloseButton={false}
        className={props.side === "right" ? "w-[30rem] max-w-[calc(100vw-3rem)]" : "max-h-[92dvh]"}
        variant={props.side === "right" ? "default" : "phone"}
        initialFocus={body}
      >
        {target?.chat ? (
          <ChatSteer ref={body} app={target.app} chat={target.chat} onClose={props.onClose} />
        ) : target ? (
          <SteerBody
            ref={body}
            app={target.app}
            chat={null}
            items={[]}
            meta={null}
            initialText={target.text ?? ""}
            onClose={props.onClose}
          />
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}

function ChatSteer({
  ref,
  ...props
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly app: string;
  readonly chat: NonNullable<SteerTarget["chat"]>;
  readonly onClose: () => void;
}) {
  const { items, meta, loaded } = useWorkItems(props.chat.threadId);
  return (
    <SteerBody
      ref={ref}
      app={props.app}
      chat={props.chat}
      items={items}
      meta={loaded ? meta : null}
      onClose={props.onClose}
    />
  );
}

const allBacklog = (page: RepoPage | null) =>
  page
    ? (["now", "next", "later", "parked", "done"] as const).flatMap((lane) =>
        page.backlog[lane].map((item) => ({
          id: item.id,
          title: item.title,
          lane: item.lane,
          agent: item.agent,
        })),
      )
    : [];

/** The phone's rows that name a Work Item (to test, held, raised), for "#41" from a repo. */
const phoneRows = (phone: PhoneNow) => [
  ...phone.toTest,
  ...(phone.held ?? []),
  ...phone.needs.flatMap((need) =>
    need.item ? [{ threadId: need.threadId, app: need.app, item: need.item }] : [],
  ),
];

/** A chat that isn't one of the repo's agents' (a Work Item's or a question's): its name. */
const otherName = (chip: SteerChip) =>
  chip.kind === "lane"
    ? (chip.tell?.name ?? "its chat")
    : chip.kind === "park"
      ? "its chat"
      : chip.name;

/** Every chip that messages someone says which chat, in words. */
const targetLabel = (chat: SteerChat) => `${shortName(chat.name)} · ${chatWhere(chat)}`;

/** The sheet's own frame, or none inside another one (the desktop home's Steer panel). */
function Frame({
  ref,
  bare,
  children,
}: {
  readonly bare: boolean;
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly children: ReactNode;
}) {
  if (bare) return <div className="flex flex-col gap-3">{children}</div>;
  return <SheetFrame ref={ref}>{children}</SheetFrame>;
}

interface Kept {
  readonly chip: SteerChip;
  readonly on: boolean;
}

/** How one repo's part did when the desktop Steer panel sent everything (#11 pass 2). */
export interface SteerPartResult {
  readonly app: string;
  readonly sent: number;
  readonly failed: ReadonlyArray<{ readonly label: string; readonly error: string }>;
  readonly switched: number;
}

/**
 * The desktop Steer panel's hold on one repo's part (#11 pass 2): how many chips are ticked, and
 * send them; what fails stays ticked in the part, the rest is cleared.
 */
export interface SteerPartHandle {
  readonly send: (mode: SteerMode) => Promise<SteerPartResult>;
}

export function SteerBody({
  ref,
  ...props
}: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly app: string;
  readonly chat: SteerTarget["chat"];
  readonly items: ReadonlyArray<WorkItem>;
  readonly meta: ItemsMeta | null;
  readonly initialText?: string;
  /** Drawn inside another frame (the desktop home's Steer panel): no frame of its own. */
  readonly bare?: boolean;
  /**
   * #11 pass 2: the desktop Steer panel sends every repo's part with one button. Given, this part
   * draws no How-it-goes or Send of its own and reports its ticked count instead.
   */
  readonly part?: {
    readonly handle: Ref<SteerPartHandle>;
    readonly mode: SteerMode;
    readonly onCount: (count: number) => void;
  };
  readonly onClose: () => void;
}) {
  const page = useRepoPage(props.app);
  const phone = usePhoneNow();
  const [text, setText] = useState(props.initialText ?? "");
  // Chips follow the words until Rigo edits one; then they're his until the words change again.
  const [edited, setEdited] = useState<ReadonlyArray<Kept> | null>(null);
  const [mode, setMode] = useState<SteerMode | null>(null);
  const [busy, setBusy] = useState(false);
  const dictation = useDictation((spoken) => {
    setText((current) => (current ? `${current} ${spoken}` : spoken));
    setEdited(null);
  });

  const nowMs = useScreenNow().getTime();
  const context: SteerContext = steerContext(props.app, {
    roster: page?.roster ?? [],
    backlog: allBacklog(page),
    asks: phone.asks,
    rows: phoneRows(phone),
    chat: props.chat
      ? { ...props.chat, items: props.items.filter((item) => item.status !== "done") }
      : null,
    nowMs,
  });
  const read = readSteer(text, context).map((chip) => ({ chip, on: true }));
  const now = new Date(nowMs);
  const kept = edited ?? read;
  const chosen = kept
    .filter((entry) => entry.on && sendable(entry.chip))
    .map((entry) => entry.chip);
  const twoButtons = useReleaseFlag(WORK_LINE_FLAG);
  // Send now and Save for later are two buttons; the chips read as Send now until one is pressed.
  const current: SteerMode =
    props.part?.mode ??
    (twoButtons ? "realtime" : (mode ?? (props.meta?.mode === "later" ? "later" : "realtime")));
  const pickup = props.meta
    ? pickupLabel(nextPickup(props.meta.laterTime, props.meta.lastPickupAt, now), now)
    : null;

  const change = (index: number, next: Kept) =>
    setEdited(kept.map((entry, at) => (at === index ? next : entry)));

  /** Sends what's ticked; what fails stays (alone) for Send again, the rest is cleared. */
  const run = async (how: SteerMode) => {
    dictation.stop();
    const outcome = await sendSteer(props.app, chosen, how);
    if (outcome.failed.length === 0) {
      setText("");
      setEdited(null);
      return outcome;
    }
    const failed = new Set(outcome.failed.map((entry) => entry.label));
    setEdited(
      chosen
        .filter((chip) => {
          const { verb, what } = chipLabel(chip, how === "realtime");
          return failed.has(`${verb}: ${what}`);
        })
        .map((chip) => ({ chip, on: true })),
    );
    return outcome;
  };
  const { part } = props;
  useImperativeHandle(part?.handle, () => ({
    send: async (how: SteerMode) =>
      chosen.length === 0
        ? { app: props.app, sent: 0, failed: [], switched: 0 }
        : { app: props.app, ...(await run(how)) },
  }));
  const onCount = part?.onCount;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the desktop Steer panel how many chips this part will send, so its one Send button can count them
  useEffect(() => {
    onCount?.(chosen.length);
  }, [onCount, chosen.length]);

  const send = async (how: SteerMode = current) => {
    if (chosen.length === 0 || busy) return;
    setBusy(true);
    await settle(
      async () => {
        const outcome = await run(how);
        if (outcome.failed.length === 0) {
          toastManager.add({
            type: "success",
            title:
              how === "later"
                ? `Saved ${outcome.sent} for the pickup`
                : `Sent ${outcome.sent} to ${props.chat?.name ?? props.app}`,
            ...(outcome.switched > 0
              ? {
                  description: twoButtons
                    ? `${outcome.switched} chat${outcome.switched === 1 ? "" : "s"} paused.`
                    : `${outcome.switched} chat${outcome.switched === 1 ? "" : "s"} switched to Later.`,
                }
              : {}),
          });
          props.onClose();
          return;
        }
        // Only what failed is left ticked, so Send again retries just those.
        toastManager.add({
          type: "error",
          title: `${outcome.failed.length} didn't go through`,
          description: outcome.failed.map((entry) => `${entry.label}: ${entry.error}`).join("\n"),
        });
      },
      () => {
        setBusy(false);
      },
    );
  };

  // Who a message can go to: every live chat of the repo's agents, and the steered chat.
  const targets = context.chats.filter((chat) => chat.live);
  // #15: a Now item is queued on an agent chat, so only those can get it.
  const agentTargets = targets.filter((chat) =>
    context.agents.some((agent) => agent.threadIds.includes(chat.threadId)),
  );
  const startLink = (role: string) => {
    const agent = page?.roster.find((entry) => entry.role === role);
    return page && agent ? startAgentLink(page, agent) : null;
  };
  return (
    <Frame bare={props.bare === true} ref={ref}>
      <PanelTitle>
        Steer {props.app}
        {props.chat ? (
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {props.chat.name}
          </span>
        ) : null}
      </PanelTitle>
      <p className="text-xs text-muted-foreground">
        Moves backlog items and tells the repo's existing agents; it never creates an agent.
      </p>
      <div className="flex items-end gap-1.5">
        <Textarea
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setEdited(null);
          }}
          placeholder={`"Vendor history next. Park #44 until Friday. Front-end, ship it."`}
          aria-label="What to steer"
          className="min-h-24 flex-1"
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
      {kept.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase">What I'll do</h3>
          <ul className="flex flex-col gap-1.5">
            {kept.map((entry, index) => (
              <ChipRow
                // oxlint-disable-next-line react/no-array-index-key -- chips are positional: one per sentence, re-read as the words change
                key={index}
                entry={entry}
                realtime={current === "realtime"}
                chats={context.chats}
                targets={targets}
                agentTargets={agentTargets}
                startLink={startLink}
                onLeave={props.onClose}
                onChange={(next) => change(index, next)}
              />
            ))}
          </ul>
          {edited ? (
            <p className="text-2xs text-muted-foreground">
              Changing the words reads them again and drops your edits.
            </p>
          ) : null}
        </section>
      ) : (
        <p className="text-xs text-muted-foreground">
          Say several things at once: move a backlog item ("vendor history next"), park ("park #44
          until Friday"), answer ("front-end, ship it"), or tell an agent anything.
        </p>
      )}
      {part ? null : twoButtons ? (
        <>
          <p className="text-xs text-muted-foreground">
            Send now: the agents get it now. Save for later: held, no tokens used, until the chat's
            daily pickup{pickup ? ` (${pickup})` : ""}; the chats it goes to are paused.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              size="xl"
              variant="outline"
              disabled={chosen.length === 0 || busy}
              onClick={() => void send("later")}
            >
              Save for later
            </Button>
            <Button
              size="xl"
              disabled={chosen.length === 0 || busy}
              onClick={() => void send("realtime")}
            >
              <SendIcon />
              Send now{chosen.length > 0 ? ` (${chosen.length})` : ""}
            </Button>
          </div>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted-foreground uppercase">
              How it goes
            </span>
            <Segmented
              label="How it goes"
              value={current}
              options={[
                { id: "realtime", label: "Realtime" },
                {
                  id: "later",
                  label: pickup ? `Later (${pickup.replace(/^today at /, "")})` : "Later",
                },
              ]}
              onChange={setMode}
            />
            <p className="text-xs text-muted-foreground">
              {current === "realtime"
                ? "Realtime: the agents get it now."
                : "Later: saved, no tokens used, picked up at the chat's daily time. Chats it goes to switch to Later."}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button size="xl" variant="outline" onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              size="xl"
              disabled={chosen.length === 0 || busy}
              onClick={() => void send(current)}
            >
              <SendIcon />
              {current === "later" ? "Save" : "Send now"}
              {chosen.length > 0 ? ` (${chosen.length})` : ""}
            </Button>
          </div>
        </>
      )}
    </Frame>
  );
}

export function Segmented<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly id: T; readonly label: string }>;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={props.label}
      className="grid overflow-hidden rounded-xl border text-sm"
      style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }}
    >
      {props.options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={props.value === option.id}
          onClick={() => props.onChange(option.id)}
          className={cn(
            "min-h-11 cursor-pointer border-r px-1 font-medium last:border-r-0",
            props.value === option.id
              ? "bg-primary text-primary-foreground"
              : "bg-card text-muted-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const LANES: ReadonlyArray<SteerLane> = ["now", "next", "later", "parked"];
const DELIVERIES: ReadonlyArray<SteerDelivery> = ["next", "now"];

/** One chip: tick to keep, Edit to change where it goes and what it says. */
function ChipRow(props: {
  readonly entry: Kept;
  readonly realtime: boolean;
  /** Every chat a chip can name, to say where it goes. */
  readonly chats: ReadonlyArray<SteerChat>;
  /** The live chats a message can go to. */
  readonly targets: ReadonlyArray<SteerChat>;
  /** #15: the live agent chats a Now item can be queued on. */
  readonly agentTargets: ReadonlyArray<SteerChat>;
  readonly startLink: (role: string) => string | null;
  /** Leaving the sheet (to open or start a chat). */
  readonly onLeave: () => void;
  readonly onChange: (next: Kept) => void;
}) {
  const { entry } = props;
  const { chip } = entry;
  const [editing, setEditing] = useState(false);
  const openChat = useOpenChat();
  const router = useRouter();
  const { verb, what } = chipLabel(chip, props.realtime);
  const set = (next: SteerChip) => props.onChange({ ...entry, chip: next });
  const missing = chip.kind === "message" ? chip.missing : undefined;
  const threadId = props.realtime || chip.kind !== "lane" ? chipThread(chip) : null;
  const to = threadId ? props.chats.find((chat) => chat.threadId === threadId) : undefined;
  const start = missing ? props.startLink(missing.role) : null;
  const toBacklog = () =>
    chip.kind === "message" &&
    props.onChange({
      on: true,
      chip: {
        kind: "message",
        threadId: null,
        name: "the backlog",
        text: chip.text,
        delivery: "backlog",
      },
    });
  const pickTarget = (id: string) => {
    if (chip.kind !== "message") return;
    if (id === "backlog") return toBacklog();
    const target = props.targets.find((chat) => chat.threadId === id);
    props.onChange({
      on: true,
      chip: {
        kind: "message",
        threadId: id,
        name: target?.name ?? chip.name,
        text: chip.text,
        delivery: chip.delivery === "backlog" ? "next" : chip.delivery,
      },
    });
  };
  return (
    <li
      className={cn("flex flex-col gap-2 rounded-xl border bg-card p-2", !entry.on && "opacity-60")}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          role="checkbox"
          aria-checked={entry.on}
          aria-label={entry.on ? `Don't ${verb}` : verb}
          onClick={() => props.onChange({ ...entry, on: !entry.on })}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center"
        >
          <span
            className={cn(
              "flex size-6 items-center justify-center rounded-md border-2",
              entry.on ? "border-primary bg-primary text-primary-foreground" : "border-border",
            )}
          >
            {entry.on ? <CheckIcon className="size-4" /> : null}
          </span>
        </button>
        <span className="flex min-w-0 flex-1 flex-col py-1 text-sm">
          <span className="font-semibold">{verb}</span>
          <span className={cn("break-words", !entry.on && "line-through")}>{what}</span>
          {threadId ? (
            <span className="flex items-start gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 py-1.5 break-words">
                → {to ? targetLabel(to) : otherName(chip)}
              </span>
              <button
                type="button"
                className="inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-0.5 px-1 font-medium text-primary underline-offset-2 hover:underline"
                onClick={() => {
                  props.onLeave();
                  openChat(threadId, to?.environmentId ?? null);
                }}
              >
                Open <ExternalLinkIcon className="size-3" />
              </button>
            </span>
          ) : null}
        </span>
        <Tip tip={editing ? "Done editing" : "Edit"}>
          <Button
            size="icon-xl"
            variant="ghost"
            aria-label={editing ? "Done editing" : "Edit"}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            {editing ? <CheckIcon /> : <PencilIcon />}
          </Button>
        </Tip>
      </div>
      {missing ? (
        <div className="flex flex-col gap-1.5 ps-1">
          <p className="text-xs text-muted-foreground">
            The repo has no live {shortName(missing.name)} chat, so this isn't sent anywhere yet.
          </p>
          <div className="flex flex-col gap-1.5">
            <Button
              size="lg"
              variant="outline"
              className="h-11"
              disabled={start === null}
              onClick={() => {
                if (!start) return;
                props.onLeave();
                router.history.push(start);
              }}
            >
              <PlusIcon /> Start a chat
            </Button>
            <Button size="lg" variant="outline" className="h-11" onClick={toBacklog}>
              <ListPlusIcon /> Put it on the backlog
            </Button>
          </div>
          {props.targets.length > 0 ? (
            <TargetPicker
              label="Or send it to"
              value={null}
              targets={props.targets}
              onChange={pickTarget}
            />
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <div className="flex flex-col gap-2 ps-1">
          {chip.kind === "lane" ? (
            <Segmented
              label="Move to"
              value={chip.lane}
              options={LANES.map((lane) => ({ id: lane, label: LANE_LABEL[lane] }))}
              onChange={(lane) => set({ ...chip, lane })}
            />
          ) : null}
          {chip.kind === "lane" && chip.lane === "now" && props.realtime ? (
            <TargetPicker
              label="Who gets it"
              value={chip.tell?.threadId ?? "nobody"}
              targets={props.agentTargets}
              extra={{ id: "nobody", label: "Nobody" }}
              onChange={(id) => {
                const target = props.agentTargets.find((chat) => chat.threadId === id);
                set({
                  ...chip,
                  tell: target ? { threadId: target.threadId, name: target.name } : null,
                });
              }}
            />
          ) : null}
          {chip.kind === "park" ? (
            <Field look="label" label="When to pick it up">
              <Input
                value={chip.reason}
                onChange={(event) => set({ ...chip, reason: event.target.value })}
              />
            </Field>
          ) : null}
          {chip.kind === "answer" ? (
            <>
              <p className="text-xs text-muted-foreground">
                #{chip.number} asked: {chip.asked}
              </p>
              <Field look="label" label="Your answer">
                <Input
                  value={chip.text}
                  onChange={(event) => set({ ...chip, text: event.target.value })}
                />
              </Field>
            </>
          ) : null}
          {chip.kind === "message" ? (
            <>
              {missing ? null : (
                <TargetPicker
                  label="Who hears it"
                  value={chip.threadId ?? "backlog"}
                  targets={props.targets}
                  extra={{ id: "backlog", label: "The backlog (nobody told)" }}
                  onChange={pickTarget}
                />
              )}
              {chip.threadId || missing ? (
                <Segmented
                  label="When"
                  value={chip.delivery === "backlog" ? "next" : chip.delivery}
                  options={DELIVERIES.map((delivery) => ({
                    id: delivery,
                    label: DELIVERY_LABEL[delivery],
                  }))}
                  onChange={(delivery) => set({ ...chip, delivery })}
                />
              ) : null}
              <Field look="label" label="What it says">
                <Textarea
                  value={chip.text}
                  onChange={(event) => set({ ...chip, text: event.target.value })}
                  className="min-h-16"
                />
              </Field>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Pick a chat by its agent, title and machine (live chats only), or the extra choice. */
function TargetPicker(props: {
  readonly label: string;
  readonly value: string | null;
  readonly targets: ReadonlyArray<SteerChat>;
  readonly extra?: { readonly id: string; readonly label: string };
  readonly onChange: (id: string) => void;
}) {
  const options = [
    ...props.targets.map((chat) => ({ id: chat.threadId, label: targetLabel(chat) })),
    ...(props.extra ? [props.extra] : []),
  ];
  return (
    <div role="radiogroup" aria-label={props.label} className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={props.value === option.id}
          onClick={() => props.onChange(option.id)}
          className={cn(
            "min-h-11 cursor-pointer rounded-lg border px-3 py-2 text-left text-sm break-words",
            props.value === option.id
              ? "border-primary bg-primary/10 font-medium"
              : "bg-card text-muted-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
