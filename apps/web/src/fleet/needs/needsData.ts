import { Option, Schema } from "effect";

import { chatHref, itemHref } from "../fleetLinks";
import { createHubResource } from "../hubResource";

/**
 * Fleet fork (#27): the hub's GET /fleet/needs (fleet/hub/needs.mjs), everything agents raised to
 * Rigo across every chat — approvals, questions, being stuck, issues, failed deploys.
 */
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
  /** #68: a helper still quiet after its dev thread was woken; older hubs leave it out. */
  stalled: Schema.optional(Schema.Boolean),
  /** A question the agent left only in its chat reply (#54); older hubs leave it out. */
  chatAsk: Schema.optional(Schema.String),
  question: Schema.optional(Schema.String),
  /** #80: an auditor finding (contract break or false claim); older hubs leave it out. */
  finding: Schema.optional(Schema.String),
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
});
export type NeedsCount = typeof NeedsCount.Type;
export { NeedsCount as NeedsCountSchema };

const Needs = Schema.Struct({
  needs: Schema.Array(Need),
  snoozed: Schema.Number,
  count: Schema.optional(NeedsCount),
  /** Older hubs leave it out. */
  reminders: Schema.optional(Schema.Array(Reminder)),
});
export type Need = typeof Need.Type;
export type Reminder = typeof Reminder.Type;
export { Reminder as ReminderSchema };
export { Need as NeedSchema };
export type NeedsList = typeof Needs.Type;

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
export const useNeeds = resource.useValue;
export const refreshNeeds = resource.refresh;

export const NEED_LABEL: Record<Need["kind"], string> = {
  approval: "Approval",
  question: "Question",
  stuck: "Stuck",
  issue: "Issue",
};

/** What a reminder needs to be saved: everything but when (the hub stamps it). */
export type ReminderInput = Omit<Reminder, "at">;

async function postReminder(body: Record<string, unknown>): Promise<void> {
  const response = await fetch("/fleet/reminders", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return;
  const answer = (await response.json().catch(() => ({}))) as { error?: string };
  throw new Error(answer.error ?? `The hub answered ${response.status}`);
}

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
    readonly stalled?: boolean | undefined;
    readonly chatAsk?: string | undefined;
    readonly question?: string | undefined;
    readonly item: { readonly id: string } | null;
  },
  answer: string,
): Record<string, unknown> {
  // #80: Wrong tunes the auditor; anything else (Resolved, Got it) marks it handled.
  if (need.finding !== undefined)
    return {
      op: "finding-resolve",
      finding: need.finding,
      outcome: answer === "Wrong" ? "wrong" : "resolved",
    };
  if (need.stalled === true) return { op: "stall-ack", item: need.item?.id };
  if (need.deploy !== undefined) return { op: "deploy-ack", deploy: need.deploy };
  // #84: seeing the deployed notice clears it.
  if (need.deployed !== undefined) return { op: "deploy-ack", deploy: need.deployed };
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

/** The Work Items change that snoozes a Needs you entry until a time. */
export function needSnoozeBody(
  need: {
    readonly chatAsk?: string | undefined;
    readonly question?: string | undefined;
    readonly stalled?: boolean | undefined;
    readonly item: { readonly id: string } | null;
  },
  until: Date,
): Record<string, unknown> {
  if (need.stalled === true)
    return { op: "stall-ack", item: need.item?.id, until: until.toISOString() };
  if (need.chatAsk !== undefined)
    return { op: "chat-ask-snooze", chatAsk: need.chatAsk, until: until.toISOString() };
  if (need.question !== undefined)
    return {
      op: "question-snooze",
      item: need.item?.id,
      question: need.question,
      until: until.toISOString(),
    };
  return { op: "snooze", item: need.item?.id, until: until.toISOString() };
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
  return [...needSource(need), need.item ? itemLabel(need.item) : null].filter(Boolean).join(" › ");
}

/** Where a Needs you entry's "Open" link goes (#58): its Work Item, else its chat. */
export interface NeedLink {
  readonly href: string;
  readonly label: "Open item" | "Open chat" | "Open ticket";
}

/** The entry's Work Item (or chat, for a chat-only ask); null while its machine is unknown. */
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
