import { Option, Schema } from "effect";

import { chatHref, itemHref } from "../fleetLinks";
import { createHubResource } from "../hubResource";
import { postHub } from "../hubPost";
import { changeWorkItems } from "../workItems/workItemsStore";

/** The four Needs you types: blocking, question, pre-release, post-release. */
const NeedType = Schema.Literals(["blocking", "question", "pre-release", "post-release"]);
export type NeedType = typeof NeedType.Type;

/**
 * Fleet fork (#27, #99): the hub's GET /fleet/needs (fleet/hub/phoneNow.mjs), everything agents
 * raised to Rigo across every chat — approvals, questions, being stuck, issues, failed deploys —
 * and what the phone shows around it.
 */
/** Entry rules: one choice and what it does; older hubs leave them out. */
const Choice = Schema.Struct({
  label: Schema.String,
  does: Schema.optional(Schema.String),
});
/** Entry rules: the same question from another chat, answered with this one. */
const Twin = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  chat: Schema.optional(Schema.NullOr(Schema.String)),
  agent: Schema.optional(Schema.NullOr(Schema.String)),
});
/** Entry history: one event in an entry's history; older hubs send none. */
const HistoryEvent = Schema.Struct({
  at: Schema.String,
  by: Schema.optional(Schema.String),
  what: Schema.String,
  text: Schema.optional(Schema.String),
  kind: Schema.optional(Schema.String),
  option: Schema.optional(Schema.String),
});
const EntryHistoryFields = {
  /** Stable for the entry's life, across reads. */
  entryId: Schema.optional(Schema.String),
  history: Schema.optional(Schema.Array(HistoryEvent)),
  /** Rigo sent it back with Fix this option: the agent is rewriting it. */
  rewriting: Schema.optional(Schema.Struct({ option: Schema.String, why: Schema.String })),
};
export type HistoryEvent = typeof HistoryEvent.Type;
const EntryRuleFields = {
  /** A chat blocked on a prompt in T3 itself: answered in the chat, never snoozed. */
  chatWaiting: Schema.optional(Schema.String),
  choices: Schema.optional(Schema.Array(Choice)),
  /** What Rigo's answer changes. */
  changes: Schema.optional(Schema.String),
  /** What led to it, in up to three lines. */
  background: Schema.optional(Schema.Array(Schema.String)),
  alsoFrom: Schema.optional(Schema.Array(Twin)),
  /** Allow asks: links to what the entry names (a commit, a page). */
  links: Schema.optional(Schema.Array(Schema.Struct({ label: Schema.String, url: Schema.String }))),
  /** What the ask wants done, in order, each with its link; older hubs leave it out. */
  steps: Schema.optional(
    Schema.Array(Schema.Struct({ text: Schema.String, url: Schema.optional(Schema.String) })),
  ),
  /** The key "Already answered" closes it by; left out where it can't be put away. */
  settleKey: Schema.optional(Schema.String),
};
/** whether it alerts now (work has stopped) or waits for the next check-in; older hubs leave it out. */
const CheckInFields = {
  when: Schema.optional(Schema.Literals(["now", "checkin"])),
  /** Open at a check-in on an earlier day (4:00 rolls to 9:00 the next weekday). */
  carriedOver: Schema.optional(Schema.Boolean),
};
const Need = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  app: Schema.NullOr(Schema.String),
  /** The machine the chat runs on (#13); older hubs leave it out. */
  machine: Schema.optional(Schema.NullOr(Schema.String)),
  item: Schema.NullOr(
    Schema.Struct({ id: Schema.String, number: Schema.Number, title: Schema.String }),
  ),
  deploy: Schema.optional(Schema.String),
  /** #84: a deploy that went live, an FYI that clears once Rigo has seen it; older hubs leave it out. */
  deployed: Schema.optional(Schema.String),
  /** #68: a release batch waiting for Rigo's Approve; older hubs leave it out. */
  batch: Schema.optional(Schema.String),
  /** A release one press ships: its number and every item in it; older hubs leave it out. */
  release: Schema.optional(
    Schema.Struct({
      number: Schema.Number,
      items: Schema.Array(Schema.Struct({ number: Schema.Number, title: Schema.String })),
    }),
  ),
  /** #68: a helper still quiet after its dev thread was woken; older hubs leave it out. */
  stalled: Schema.optional(Schema.Boolean),
  /** A question the agent left only in its chat reply (#54); older hubs leave it out. */
  chatAsk: Schema.optional(Schema.String),
  question: Schema.optional(Schema.String),
  /** #80: an auditor finding (contract break or false claim); older hubs leave it out. */
  finding: Schema.optional(Schema.String),
  /** Shared machine logins expire on this day; clears once they are re-paired. */
  loginExpiry: Schema.optional(Schema.String),
  /** #88: a machine whose hub key waits for Rigo's Allow (its environment id); older hubs leave it out. */
  machineKey: Schema.optional(Schema.String),
  /** Which of the repo's agents asked ("Front-end developer"); older hubs leave it out. */
  agent: Schema.optional(Schema.NullOr(Schema.String)),
  kind: Schema.Literals(["stuck", "approval", "question", "issue"]),
  urgent: Schema.Boolean,
  /** Whether Rigo can act on it from his phone (#2); older hubs leave it out. */
  where: Schema.optional(Schema.Literals(["phone", "computer"])),
  text: Schema.String,
  options: Schema.Array(Schema.String),
  at: Schema.String,
  /** The chat moved on since this was raised (#6); older hubs leave it out. */
  maybeSettled: Schema.optional(Schema.Boolean),
  /** Blocking, question, pre-release or post-release; hubs with the types off leave it out. */
  type: Schema.optional(NeedType),
  /** Why it matters and what the agent recommends, in a sentence each. */
  why: Schema.optional(Schema.String),
  rec: Schema.optional(Schema.String),
  /** The asking chat's role ("developer"), for the order within a type. */
  role: Schema.optional(Schema.NullOr(Schema.String)),
  /** Where it sits on the one list: its repo, and its group in it; older hubs leave them out. */
  repo: Schema.optional(Schema.NullOr(Schema.String)),
  group: Schema.optional(
    Schema.Struct({
      kind: Schema.Literals(["ticket", "helper", "agent", "chat"]),
      key: Schema.String,
      name: Schema.optional(Schema.NullOr(Schema.String)),
      threadId: Schema.optional(Schema.String),
    }),
  ),
  ...EntryRuleFields,
  ...EntryHistoryFields,
  ...CheckInFields,
});
/** "Remind me at my computer" (#8): a check or need saved on the hub until Rigo is at one. */
const Reminder = Schema.Struct({
  key: Schema.String,
  kind: Schema.Literals(["check", "need"]),
  threadId: Schema.NullOr(Schema.String),
  itemId: Schema.NullOr(Schema.String),
  testId: Schema.NullOr(Schema.String),
  number: Schema.NullOr(Schema.Number),
  title: Schema.String,
  text: Schema.String,
  app: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  environmentId: Schema.NullOr(Schema.String),
  at: Schema.String,
});
/** #95: the one Needs you number and its groups, the hub's count; older hubs leave it out. */
const NeedsCount = Schema.Struct({
  total: Schema.Number,
  answer: Schema.Number,
  approve: Schema.Number,
  problems: Schema.Number,
  test: Schema.Number,
  /** the same count per repo, every chat of it included; older hubs leave it out. */
  byRepo: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        total: Schema.Number,
        answer: Schema.Number,
        approve: Schema.Number,
        problems: Schema.Number,
        test: Schema.Number,
      }),
    ),
  ),
});
export type NeedsCount = typeof NeedsCount.Type;
export { NeedsCount as NeedsCountSchema };

const ItemRef = Schema.Struct({ id: Schema.String, number: Schema.Number, title: Schema.String });
const Where = {
  threadId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  app: Schema.NullOr(Schema.String),
  /** Which of the repo's agents the chat is; older hubs leave it out. */
  agent: Schema.optional(Schema.NullOr(Schema.String)),
  /** The machine the chat runs on (#13); older hubs leave it out. */
  machine: Schema.optional(Schema.NullOr(Schema.String)),
};
const Ask = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  /** The question card's id; null for a question the agent raised on the item. */
  question: Schema.NullOr(Schema.String),
  text: Schema.String,
  options: Schema.Array(Schema.String),
  at: Schema.String,
  /** The chat moved on since this was asked (#6); older hubs leave it out. */
  maybeSettled: Schema.optional(Schema.Boolean),
  type: Schema.optional(NeedType),
  why: Schema.optional(Schema.String),
  rec: Schema.optional(Schema.String),
  role: Schema.optional(Schema.NullOr(Schema.String)),
  /** a question asked in the chat itself (Allow / Decline included); older hubs leave it out. */
  chatAsk: Schema.optional(Schema.String),
  ...EntryRuleFields,
  ...EntryHistoryFields,
  ...CheckInFields,
});
const TicketSummary = Schema.Struct({
  issue: Schema.NullOr(Schema.String),
  resolution: Schema.NullOr(Schema.String),
  procore: Schema.NullOr(Schema.String),
  /** The ticket screen's three lines; tickets from before them have none. */
  asked: Schema.optional(Schema.NullOr(Schema.String)),
  stands: Schema.optional(Schema.NullOr(Schema.String)),
  next: Schema.optional(Schema.NullOr(Schema.String)),
  at: Schema.optional(Schema.NullOr(Schema.String)),
});
export type TicketSummary = typeof TicketSummary.Type;
export { TicketSummary as TicketSummarySchema };

const Hotfix = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  title: Schema.String,
  who: Schema.NullOr(Schema.String),
  state: Schema.String,
  waitingFor: Schema.NullOr(Schema.String),
  at: Schema.String,
  /** The ticket's details (#13); older hubs leave them out. */
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  link: Schema.optional(Schema.NullOr(Schema.String)),
  steps: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String, at: Schema.String }))),
  messages: Schema.optional(
    Schema.Array(Schema.Struct({ from: Schema.String, text: Schema.String, at: Schema.String })),
  ),
  /** The agent's three short summaries (#13); drafted replies are retired. */
  summary: Schema.optional(Schema.NullOr(TicketSummary)),
  agent: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        threadId: Schema.String,
        environmentId: Schema.NullOr(Schema.String),
        chat: Schema.NullOr(Schema.String),
        machine: Schema.NullOr(Schema.String),
      }),
    ),
  ),
});
const SnoozedTicket = Schema.Struct({ ...Hotfix.fields, until: Schema.String });
/** A snoozed row the hub keeps no record of: a chat's approval or questions, a failed deploy. */
const RowSnooze = Schema.Struct({
  key: Schema.String,
  until: Schema.String,
  /** The row's time when snoozed; a row that has moved on since shows again. */
  rowAt: Schema.String,
  title: Schema.String,
  detail: Schema.String,
});
const ToTest = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  toTest: Schema.Number,
  /** The item's status (#7); older hubs leave it out. */
  status: Schema.optional(Schema.String),
});
/** one row of the review queue: a test card, or a mockup or sheet to mark. */
const ReviewRow = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  kind: Schema.Literals(["test", "mockup", "sheet"]),
  card: Schema.String,
  text: Schema.String,
  /** A review's one sentence of what he judges; older hubs leave it out. */
  judge: Schema.optional(Schema.String),
  where: Schema.NullOr(Schema.Literals(["phone", "computer"])),
  build: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  pass: Schema.NullOr(Schema.String),
  /** A test card's picture and check; older hubs leave them out. */
  images: Schema.optional(Schema.Array(Schema.String)),
  checkedAt: Schema.optional(Schema.NullOr(Schema.String)),
  unchecked: Schema.optional(Schema.NullOr(Schema.String)),
  live: Schema.optional(Schema.Boolean),
  at: Schema.String,
  ...CheckInFields,
});
/** An item waiting on someone else or parked (#7), with its reason. */
const Held = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  status: Schema.Literals(["waiting", "parked"]),
  reason: Schema.NullOr(Schema.String),
  at: Schema.String,
});

/**
 * an item at Test with nothing for Rigo and no change since `since`; or one an agent put
 * at Waiting on him, `waiting` its reason, nothing asked.
 */
const Stuck = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  since: Schema.String,
  waiting: Schema.optional(Schema.String),
});

/** a milestone that finished ahead of its check-in; it shows until that check-in. */
const EarlyFinish = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  item: Schema.Struct({ number: Schema.Number, title: Schema.String }),
  milestone: Schema.NullOr(Schema.String),
  charter: Schema.Struct({ number: Schema.Number, title: Schema.String }),
  at: Schema.String,
  checkIn: Schema.Struct({ at: Schema.String, time: Schema.String }),
});
export type EarlyFinish = typeof EarlyFinish.Type;

const CheckIn = Schema.Struct({
  zone: Schema.String,
  times: Schema.Array(Schema.String),
  /** The next check-in: its instant and its label ("12:30"). */
  next: Schema.Struct({ at: Schema.String, time: Schema.String }),
  /** How many alert now, and how many wait for the check-in (reviews and sketches included). */
  now: Schema.Number,
  checkin: Schema.Number,
  carriedOver: Schema.Number,
  /** About how long the check-in takes, and what it holds ("1 review, 1 sketch, 2 questions"). */
  minutes: Schema.Number,
  summary: Schema.String,
  weekend: Schema.Boolean,
  lastAlert: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["now", "checkin"]),
      time: Schema.optional(Schema.String),
      at: Schema.String,
    }),
  ),
  /** milestones that finished ahead of their check-in; hubs without the flag leave it out. */
  early: Schema.optional(Schema.Array(EarlyFinish)),
});
export type CheckIn = typeof CheckIn.Type;

/**
 * #99: the one Needs you read, for the computer and the phone. Everything past the list itself
 * is what the phone shows around it (phoneNowData); older hubs leave those out.
 */
const LaterNeed = Schema.Struct({ ...Need.fields, until: Schema.String });
const Needs = Schema.Struct({
  needs: Schema.Array(Need),
  snoozed: Schema.Number,
  /** Every entry put off with Later, soonest back first; older hubs leave it out. */
  later: Schema.optional(Schema.Array(LaterNeed)),
  count: Schema.optional(NeedsCount),
  reminders: Schema.optional(Schema.Array(Reminder)),
  asks: Schema.optional(Schema.Array(Ask)),
  hotfixes: Schema.optional(Schema.Array(Hotfix)),
  snoozedTickets: Schema.optional(Schema.Array(SnoozedTicket)),
  rowSnoozes: Schema.optional(Schema.Array(RowSnooze)),
  toTest: Schema.optional(Schema.Array(ToTest)),
  held: Schema.optional(Schema.Array(Held)),
  /** items stuck with an agent; hubs without the flag leave it out. */
  stuck: Schema.optional(Schema.Array(Stuck)),
  /** the review queue; older hubs leave it out. */
  review: Schema.optional(Schema.Array(ReviewRow)),
  /** the next check-in (9:00, 12:30, 4:00 his time, weekdays) and what waits for it. */
  checkIn: Schema.optional(CheckIn),
});
export type Need = typeof Need.Type;
export type LaterNeed = typeof LaterNeed.Type;
export type Reminder = typeof Reminder.Type;
export { Reminder as ReminderSchema };
export { Need as NeedSchema };
export type NeedsList = typeof Needs.Type;
export type Ask = typeof Ask.Type;
export type ReviewRow = typeof ReviewRow.Type;
export type Hotfix = typeof Hotfix.Type;
export type SnoozedTicket = typeof SnoozedTicket.Type;
export type RowSnooze = typeof RowSnooze.Type;
export type HeldItem = typeof Held.Type;
export type StuckItem = typeof Stuck.Type;
export type ToTestRow = typeof ToTest.Type;

const EMPTY: NeedsList = { needs: [], snoozed: 0, reminders: [] };
const decode = Schema.decodeUnknownOption(Needs);
const resource = createHubResource(
  "/fleet/needs",
  (body) => Option.getOrElse(decode(body), () => EMPTY),
  EMPTY,
  15_000,
  { live: true },
);

/** The Needs you list; empty off the hub. Refreshes every 15 s. */
export function useNeeds(): NeedsList {
  return resource.useValue();
}
export const refreshNeeds = resource.refresh;

const NEED_LABEL: Record<Need["kind"], string> = {
  approval: "Approval",
  question: "Question",
  stuck: "Stuck",
  issue: "Issue",
};

/** What a reminder needs to be saved: everything but when (the hub stamps it). */
export type ReminderInput = Omit<Reminder, "at">;

const postReminder = (body: Record<string, unknown>) => postHub("/fleet/reminders", body);

/** Saves "Remind me at my computer" on the hub (#8). */
export const saveReminder = (reminder: ReminderInput) =>
  postReminder({ ...reminder }).then(() => refreshNeeds());

/** Clears one reminder by hand. */
export const clearReminder = (key: string) =>
  postReminder({ key, clear: true }).then(() => refreshNeeds());

/** The reminder key for a check, or for what was raised on an item. */
export const reminderKey = {
  check: (threadId: string, itemId: string, testId: string) =>
    `check:${threadId}:${itemId}:${testId}`,
  need: (needId: string) => `need:${needId}`,
};

/** The Work Items change that answers a Needs you entry (#54: a chat question has its own). */
export function needAnswerBody(
  need: {
    readonly finding?: string | undefined;
    readonly deploy?: string | undefined;
    readonly deployed?: string | undefined;
    readonly batch?: string | undefined;
    readonly release?:
      | { readonly number: number; readonly items: ReadonlyArray<{ readonly number: number }> }
      | undefined;
    readonly stalled?: boolean | undefined;
    readonly chatAsk?: string | undefined;
    readonly question?: string | undefined;
    readonly item: { readonly id: string } | null;
  },
  answer: string,
): Record<string, unknown> {
  if (need.stalled === true) return { op: "stall-ack", item: need.item?.id };
  if (need.deploy !== undefined) return { op: "deploy-ack", deploy: need.deploy };
  // #84: seeing the deployed notice clears it.
  if (need.deployed !== undefined) return { op: "deploy-ack", deploy: need.deployed };
  // Exactly what the entry listed: the hub refuses it if the release changed since.
  if (need.release !== undefined)
    return {
      op: "deploy-request",
      urgency: "now",
      release: need.release.number,
      items: need.release.items.map((item) => item.number),
    };
  if (need.batch !== undefined)
    return { op: answer === "Approve" ? "release-approve" : "release-decline", batch: need.batch };
  if (need.chatAsk !== undefined) return { op: "chat-ask-answer", chatAsk: need.chatAsk, answer };
  if (need.question !== undefined)
    return {
      op: "answer",
      item: need.item?.id,
      question: need.question,
      answer: answer || "got it",
    };
  return { op: "block-answer", item: need.item?.id, answer };
}

/** #99, choice 3: 1 hour, tonight at 7 pm (only while that's over an hour away), tomorrow at 8 am. */
export function snoozeTimes(
  now: Date,
): ReadonlyArray<{ readonly label: string; readonly until: Date }> {
  const hour = new Date(now.getTime() + 60 * 60_000);
  const tonight = new Date(now);
  tonight.setHours(19, 0, 0, 0);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  return [
    { label: "1 hour", until: hour },
    ...(tonight > hour ? [{ label: "Tonight", until: tonight }] : []),
    { label: "Tomorrow 8 am", until: tomorrow },
  ];
}

/**
 * Answers a Needs you entry (Got it, a choice, a reply): an auditor finding closes on its own
 * record (#80, #99), anything else is a change to its chat's Work Items.
 */
export function answerNeed(
  need: Parameters<typeof needAnswerBody>[0] & {
    readonly threadId: string;
    readonly machineKey?: string | undefined;
  },
  answer: string,
): Promise<unknown> {
  // #88: Allow or Decline a machine's hub key; the hub takes it only from Rigo's page.
  // Only the two buttons answer it: a "Got it" or a reply must never allow a key.
  if (need.machineKey !== undefined)
    return answer === "Allow" || answer === "Decline"
      ? postHub(`/fleet/machine-keys/${encodeURIComponent(need.machineKey)}`, {
          outcome: answer === "Decline" ? "decline" : "allow",
        })
      : Promise.reject(new Error("Allow or Decline the machine's key."));
  // #80: Wrong tunes the auditor; anything else (Resolved, Got it) marks it handled.
  if (need.finding !== undefined)
    return postHub(`/fleet/accountability/findings/${encodeURIComponent(need.finding)}`, {
      outcome: answer === "Wrong" ? "wrong" : "resolved",
    });
  return changeWorkItems(need.threadId, needAnswerBody(need, answer));
}

/** "Already answered": takes an entry the chat has settled off the list, without an answer. */
export const settleNeed = (threadId: string, key: string): Promise<unknown> =>
  changeWorkItems(threadId, { op: "ask-settled", entry: key });

/**
 * #99: what one snooze is of: a Needs you entry (the hub picks its Work Items op), a row the hub
 * keeps no record of (a chat's approval or questions, a failed deploy) or a ticket.
 */
export type SnoozeTarget =
  | {
      readonly need: {
        readonly threadId: string;
        readonly item: { readonly id: string } | null;
        readonly chatAsk?: string | undefined;
        readonly question?: string | undefined;
        readonly stalled?: boolean | undefined;
        readonly finding?: string | undefined;
        readonly batch?: string | undefined;
        readonly deploy?: string | undefined;
      };
    }
  | {
      readonly row: {
        readonly key: string;
        readonly rowAt: string;
        readonly title: string;
        readonly detail: string;
      };
    }
  | { readonly ticket: { readonly app: string; readonly id: string } };

/** The one snooze write (POST /fleet/snooze) until a time; null (or a past time) un-snoozes. */
export function snooze(target: SnoozeTarget, until: Date | null): Promise<unknown> {
  const body =
    "need" in target
      ? {
          need: {
            threadId: target.need.threadId,
            item: target.need.item ? { id: target.need.item.id } : null,
            chatAsk: target.need.chatAsk,
            question: target.need.question,
            stalled: target.need.stalled,
            finding: target.need.finding,
            batch: target.need.batch,
            deploy: target.need.deploy,
          },
        }
      : target;
  return postHub("/fleet/snooze", { ...body, until: until ? until.toISOString() : null });
}

/**
 * Who is asking, biggest first: the repo, then which of its agents (else the chat's title, left
 * out when it only repeats the repo). Every Needs you entry leads with it, so an ask reads in context.
 */
export function needSource(need: {
  readonly app?: string | null | undefined;
  readonly agent?: string | null | undefined;
  readonly chat?: string | null | undefined;
}): string[] {
  const app = need.app?.trim() || null;
  const chat = need.agent?.trim() || need.chat?.trim() || null;
  if (app && chat && chat !== app) return [app, chat];
  return [app ?? chat].filter((part): part is string => Boolean(part));
}

/** "#12 Fix the header", or "Agent asks" for the chat's pinned entry (#90, number 0). */
export const itemLabel = (item: { readonly number: number; readonly title: string }): string =>
  item.number === 0 ? item.title : `#${item.number} ${item.title}`;

/** Repo › agent › Work Item, for the line above an ask. */
export function needContext(need: {
  readonly app?: string | null | undefined;
  readonly agent?: string | null | undefined;
  readonly chat?: string | null | undefined;
  readonly item: { readonly number: number; readonly title: string } | null;
}): string {
  return needSourceText(need, { item: "label", fallback: "" });
}

/**
 * #99: who's asking, as one line: repo › agent (or chat), then the item when asked for ("#12",
 * or its label), else `fallback` ("A chat").
 */
export function needSourceText(
  need: Parameters<typeof needSource>[0] & {
    readonly item?: { readonly number: number; readonly title: string } | null | undefined;
  },
  options: { readonly item?: "number" | "label"; readonly fallback?: string } = {},
): string {
  const item =
    need.item && options.item
      ? options.item === "number"
        ? `#${need.item.number}`
        : itemLabel(need.item)
      : null;
  return [...needSource(need), item].filter(Boolean).join(" › ") || (options.fallback ?? "A chat");
}

/** Where a Needs you entry's "Open" link goes (#58): its Work Item, else its chat. */
export interface NeedLink {
  readonly href: string;
  readonly label: "Open item" | "Open chat" | "Open ticket";
}

/** The entry's Work Item (or chat, for a chat-only ask); null while its machine is unknown. */
/** The type a Needs you entry was raised as, in plain words. */
export const NEED_TYPE_LABEL: Record<NeedType, string> = {
  blocking: "Blocking next step",
  question: "Question",
  "pre-release": "Pre-release",
  "post-release": "Post-release",
};

/** The tag on a Needs you row: what kind of ask it is. */
export function needTag(need: Need): string {
  if (need.deploy !== undefined) return "Deploy failed";
  if (need.deployed !== undefined) return "Deployed";
  if (need.release !== undefined) return "Release";
  if (need.batch !== undefined) return "Release batch";
  if (need.chatAsk !== undefined) return "From chat";
  return NEED_LABEL[need.kind];
}

export const reminderTag = (reminder: Reminder) => (reminder.kind === "check" ? "Check" : "Raised");

/** Where a reminder's Open goes: its chat, at its item when it has one. */
export const reminderLink = (reminder: Reminder): NeedLink | null =>
  reminder.threadId
    ? needLink({
        threadId: reminder.threadId,
        environmentId: reminder.environmentId,
        item: reminder.number === null ? null : { number: reminder.number },
      })
    : null;

export function needLink(need: {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly item: { readonly number: number } | null;
}): NeedLink | null {
  if (need.item)
    return {
      href: itemHref(need.threadId, need.environmentId, need.item.number),
      label: "Open item",
    };
  const href = chatHref(need.threadId, need.environmentId);
  return href ? { href, label: "Open chat" } : null;
}

/** #59: what one chat raised to Rigo; the snoozed count is every chat's, so it is left out. */
export function needsOfChat(list: NeedsList, threadId: string): NeedsList {
  return {
    needs: list.needs.filter((need) => need.threadId === threadId),
    snoozed: 0,
    reminders: (list.reminders ?? []).filter((reminder) => reminder.threadId === threadId),
  };
}
