import { Option, Schema } from "effect";

import { createHubResource } from "../hubResource";
import { repoHref } from "../fleetLinks";
import {
  type Need,
  type NeedLink,
  needLink,
  NeedsCountSchema,
  NeedSchema,
  needSource,
  ReminderSchema,
} from "../needs/needsData";

/**
 * Fleet fork (#2): the hub's GET /fleet/phone-now (fleet/hub/phoneNow.mjs) — the Needs you list
 * plus what the phone shows around it: questions for the Answer tab, open hot fix tickets, checks
 * waiting on a computer and what is snoozed.
 */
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
});
const SnoozedNeed = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  kind: Schema.String,
  where: Schema.Literals(["phone", "computer"]),
  text: Schema.String,
  until: Schema.String,
});
const TicketSummary = Schema.Struct({
  issue: Schema.NullOr(Schema.String),
  resolution: Schema.NullOr(Schema.String),
  procore: Schema.NullOr(Schema.String),
  at: Schema.optional(Schema.NullOr(Schema.String)),
});
export type TicketSummary = typeof TicketSummary.Type;
export const TicketSummarySchema = TicketSummary;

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
/** An item waiting on someone else or parked (#7), with its reason. */
const Held = Schema.Struct({
  id: Schema.String,
  ...Where,
  item: ItemRef,
  status: Schema.Literals(["waiting", "parked"]),
  reason: Schema.NullOr(Schema.String),
  at: Schema.String,
});
const PhoneNow = Schema.Struct({
  needs: Schema.Array(NeedSchema),
  snoozed: Schema.Number,
  /** #95: the one Needs you number; older hubs leave it out. */
  count: Schema.optional(NeedsCountSchema),
  snoozedNeeds: Schema.Array(SnoozedNeed),
  asks: Schema.Array(Ask),
  hotfixes: Schema.Array(Hotfix),
  /** Older hubs leave these two out. */
  snoozedTickets: Schema.optional(Schema.Array(SnoozedTicket)),
  rowSnoozes: Schema.optional(Schema.Array(RowSnooze)),
  toTest: Schema.Array(ToTest),
  /** Older hubs leave it out. */
  held: Schema.optional(Schema.Array(Held)),
  /** "Remind me at my computer" (#8); older hubs leave it out. */
  reminders: Schema.optional(Schema.Array(ReminderSchema)),
});
export type PhoneNow = typeof PhoneNow.Type;
export type Ask = typeof Ask.Type;
export type SnoozedNeed = typeof SnoozedNeed.Type;
export type Hotfix = typeof Hotfix.Type;
export type SnoozedTicket = typeof SnoozedTicket.Type;
export type RowSnooze = typeof RowSnooze.Type;
export type HeldItem = typeof Held.Type;
export type ToTestRow = typeof ToTest.Type;

const EMPTY: PhoneNow = {
  needs: [],
  snoozed: 0,
  snoozedNeeds: [],
  asks: [],
  hotfixes: [],
  snoozedTickets: [],
  rowSnoozes: [],
  toTest: [],
  held: [],
  reminders: [],
};
const decode = Schema.decodeUnknownOption(PhoneNow);
const resource = createHubResource(
  "/fleet/phone-now",
  (body) => Option.getOrElse(decode(body), () => EMPTY),
  EMPTY,
  15_000,
  { live: true },
);

/** The phone's Now; empty off the hub. Refreshes every 15 s. */
export const usePhoneNow = resource.useValue;
export const refreshPhoneNow = resource.refresh;

/** Snooze choices on the phone: 1 hour, 3 hours, tomorrow at 7 am. */
export function phoneSnoozeTimes(
  now: Date,
): ReadonlyArray<{ readonly label: string; readonly until: Date }> {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(7, 0, 0, 0);
  return [
    { label: "1 h", until: new Date(now.getTime() + 60 * 60_000) },
    { label: "3 h", until: new Date(now.getTime() + 3 * 60 * 60_000) },
    { label: "Tomorrow 7 am", until: tomorrow },
  ];
}

async function postHub(path: string, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return;
  const answer = (await response.json().catch(() => ({}))) as { error?: string };
  throw new Error(answer.error ?? `The hub answered ${response.status}`);
}

/** Snoozes a ticket off Urgent until a time; null un-snoozes it. */
export const snoozeTicket = (ticket: { app: string; id: string }, until: Date | null) =>
  postHub(
    `/fleet/projects/${encodeURIComponent(ticket.app)}/tickets/${encodeURIComponent(ticket.id)}`,
    { snooze: until ? until.toISOString() : null },
  );

/** Closes a ticket with how it ended (#7 round 2); the hub files it on the backlog. */
export const closeTicket = (ticket: { app: string; id: string }, outcome: string) =>
  postHub(
    `/fleet/projects/${encodeURIComponent(ticket.app)}/tickets/${encodeURIComponent(ticket.id)}`,
    { close: outcome },
  );

/** Snoozes an Urgent row the hub keeps no record of; until null un-snoozes it. */
export const snoozeRow = (row: {
  key: string;
  until: Date | null;
  rowAt: string;
  title: string;
  detail: string;
}) =>
  postHub("/fleet/phone-now", {
    ...row,
    until: row.until ? row.until.toISOString() : null,
  });

export interface AskChat {
  readonly threadId: string;
  readonly chat: string | null;
  readonly app: string | null;
  readonly asks: ReadonlyArray<Ask>;
}

/** The Answer tab's chats: each chat's questions together, in the hub's order. */
export function asksByChat(asks: ReadonlyArray<Ask>): ReadonlyArray<AskChat> {
  const chats: AskChat[] = [];
  for (const ask of asks) {
    const last = chats.at(-1);
    if (last?.threadId === ask.threadId) (last.asks as Ask[]).push(ask);
    else chats.push({ threadId: ask.threadId, chat: ask.chat, app: ask.app, asks: [ask] });
  }
  return chats;
}

/** Work Item #98 "Agent hand-offs: close the gaps". */
export const HANDOFFS_FLAG = "6f4e344c8150";

/**
 * #98 gap 7: where a chat's questions come from, for its Needs you row: repo › chat, then the
 * items they sit on ("Agent asks" for the pinned entry, never "#0"). "A chat" when nothing
 * names it.
 */
export function askChatSource(chat: AskChat): string {
  const first = chat.asks[0];
  const source = needSource({
    app: first?.app ?? chat.app,
    agent: first?.agent ?? null,
    chat: first?.chat ?? chat.chat,
  });
  const items = [
    ...new Set(
      chat.asks.map((ask) => (ask.item.number === 0 ? "Agent asks" : `#${ask.item.number}`)),
    ),
  ];
  return source.length > 0 ? [...source, items.join(", ")].join(" › ") : "A chat";
}

/** A ticket title from what they said: its first sentence, trimmed to a short line. */
export function titleFromSaid(said: string): string {
  const text = said
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“]|["”]$/g, "");
  if (!text) return "";
  const sentence = /^(.+?[.?!])(\s|$)/.exec(text)?.[1] ?? text;
  const clean = sentence.replace(/[.?!]+$/, "");
  if (clean.length <= 70) return clean;
  // A long sentence: its first clause, when that says enough on its own.
  const clause = clean.split(/[,;:]/)[0]!.trim();
  if (clause.length >= 20 && clause.length <= 70) return clause;
  const cut = clean.slice(0, 70);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))}…`;
}

/** One row of the phone's Urgent; each opens the same sheet (NeedSheet). */
export type UrgentRow =
  | { readonly kind: "need"; readonly need: Need; readonly red: boolean; readonly at: string }
  | {
      readonly kind: "chat";
      readonly key: string;
      readonly threadId: string;
      readonly environmentId: string;
      readonly title: string;
      readonly reason: "approval" | "question";
      readonly app: string | null;
      readonly at: string;
    }
  | { readonly kind: "asks"; readonly chat: AskChat; readonly at: string }
  | { readonly kind: "hotfix"; readonly ticket: Hotfix; readonly at: string };

/**
 * The phone snooze key of a row the hub keeps no record of; null for a row snoozed on its own
 * record (a Work Item block, a ticket).
 */
export function rowSnoozeKey(row: UrgentRow): string | null {
  if (row.kind === "chat") return `chat:${row.key}`;
  if (row.kind === "asks") return `asks:${row.chat.threadId}`;
  if (row.kind === "need" && !row.need.item) return `need:${row.need.id}`;
  return null;
}

/**
 * Urgent rows less the ones snoozed by row key (a snooze counts only while the row hasn't moved
 * on), and those snoozes that are hiding a row now, for Everything else > Snoozed.
 */
export function withoutSnoozedRows(
  rows: ReadonlyArray<UrgentRow>,
  snoozes: ReadonlyArray<RowSnooze>,
): { readonly shown: UrgentRow[]; readonly hidden: RowSnooze[] } {
  const byKey = new Map(snoozes.map((snooze) => [snooze.key, snooze]));
  const shown: UrgentRow[] = [];
  const hidden: RowSnooze[] = [];
  for (const row of rows) {
    const key = rowSnoozeKey(row);
    const snooze = key ? byKey.get(key) : undefined;
    if (snooze && snooze.rowAt === row.at) hidden.push(snooze);
    else shown.push(row);
  }
  return { shown, hidden };
}

/** Whether the phone can act on a need; derived like the hub does when an older hub leaves it out. */
export const needWhere = (need: Need): "phone" | "computer" =>
  need.where ?? (need.kind === "approval" || need.kind === "question" ? "phone" : "computer");

/** The red count on the Now tab: urgent rows, less the questions that wait on the Answer tab. */
export const urgentCount = (data: PhoneNow): number =>
  data.needs.filter(
    (need) => need.urgent && !(need.kind === "question" && needWhere(need) === "phone"),
  ).length + data.hotfixes.length;

const URL_PATTERN = /https?:\/\/[^\s)\]>]+/g;

/** A short label for a link: "PR #n" or "Issue #n" for GitHub, otherwise the site's name. */
function linkLabel(url: string): string {
  const github = /github\.com\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/.exec(url);
  if (github) return `${github[1] === "pull" ? "PR" : "Issue"} #${github[2]}`;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "link";
  }
}

/**
 * A row's text without raw URLs: a link in brackets after the label it repeats is dropped, and any
 * other link becomes its short label. The sheet keeps the full text.
 */
export function shortLinks(text: string): string {
  return (
    text
      // A bracketed link right after its own label adds nothing on a phone row.
      .replace(
        /\s*\((https?:\/\/[^\s)]+)\)/g,
        (_whole, url: string, offset: number, all: string) => {
          const label = linkLabel(url);
          return all.slice(0, offset).trimEnd().endsWith(label) ? "" : ` (${label})`;
        },
      )
      .replace(URL_PATTERN, (url) => {
        // A sentence's own full stop or comma isn't part of the link.
        const end = /[.,;:!?]+$/.exec(url)?.[0] ?? "";
        return linkLabel(url.slice(0, url.length - end.length)) + end;
      })
      .replace(/\s{2,}/g, " ")
      .trim()
  );
}

/** "on igo-dell", or that the machine isn't known yet: every chat link names its machine (#13). */
export const onMachine = (machine: string | null | undefined): string =>
  machine ? `on ${machine}` : "machine not reported";

/** The three summaries a ticket shows, in order, each with its Copy (#13). */
export const SUMMARY_PARTS = [
  { key: "issue", label: "Issue" },
  { key: "resolution", label: "Resolution" },
  { key: "procore", label: "For Procore" },
] as const;

/**
 * A ticket opened from the panel (#13): the one thing it waits on Rigo for (whatever its agent
 * set), its three summaries, who asked what, and anything sent before drafts were retired. Old
 * draft replies are not shown. Built from the hub's ticket row; older hubs give only the first line.
 */
export function ticketNext(ticket: Hotfix): {
  readonly next: string;
  readonly onYou: boolean;
  readonly summaries: ReadonlyArray<{
    readonly key: (typeof SUMMARY_PARTS)[number]["key"];
    readonly label: string;
    readonly text: string | null;
  }>;
  readonly said: ReadonlyArray<{ readonly text: string; readonly at: string }>;
  readonly sent: ReadonlyArray<{ readonly text: string; readonly at: string }>;
} {
  const messages = ticket.messages ?? [];
  const said = messages.filter((message) => message.from === "them");
  const sent = messages.filter((message) => message.from === "sent");
  const who = ticket.who ?? "them";
  const next = ticket.waitingFor
    ? ticket.waitingFor
    : ticket.state === "you"
      ? "Review the summaries and close it"
      : ticket.state === "them"
        ? `Nothing for you: waiting to hear back from ${who}`
        : ticket.state === "working"
          ? "Nothing for you yet: its agent is on it"
          : "Nothing for you yet: no agent on it";
  const onYou = Boolean(ticket.waitingFor || ticket.state === "you");
  const summaries = SUMMARY_PARTS.map((part) => ({
    ...part,
    text: ticket.summary?.[part.key]?.trim() || null,
  }));
  return { next, onYou, summaries, said, sent };
}

export interface TestChat {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly app: string | null;
  readonly agent: string | null;
  readonly machine: string | null;
  readonly rows: ReadonlyArray<ToTestRow>;
}

/**
 * Ready to test grouped by where it came from (#14): one group per chat, in the order the chats
 * first appear, its items in the hub's order under it.
 */
export function toTestByChat(rows: ReadonlyArray<ToTestRow>): ReadonlyArray<TestChat> {
  const groups = new Map<string, TestChat & { rows: ToTestRow[] }>();
  for (const row of rows) {
    const group = groups.get(row.threadId);
    if (group) group.rows.push(row);
    else
      groups.set(row.threadId, {
        threadId: row.threadId,
        environmentId: row.environmentId,
        chat: row.chat,
        app: row.app,
        agent: row.agent ?? null,
        machine: row.machine ?? null,
        rows: [row],
      });
  }
  return [...groups.values()];
}

/**
 * A Ready to test group's header (#61): the repo page on top; under it which chat or agent and,
 * only when known, the machine. `chatTitle` and `machine` are what this browser could add.
 */
export function testGroupLines(
  group: Pick<TestChat, "app" | "agent" | "chat">,
  chatTitle: string | null,
  machine: string | null,
): { readonly title: string; readonly detail: string } {
  const who = group.chat ?? chatTitle ?? group.agent ?? null;
  const title = group.app ?? who ?? "Chat not reported";
  const detail = [title === who ? null : who, machine ? `on ${machine}` : null]
    .filter(Boolean)
    .join(" · ");
  return { title, detail };
}

/** Where an Urgent row's "Open" link goes (#58); null when there is nowhere to go yet. */
export function urgentRowLink(
  row: UrgentRow,
  /** #95: the repo page address builder (useRepoLinks().href). */
  ticketHref: (app: string, ticket: string) => string = repoHref,
): NeedLink | null {
  if (row.kind === "need") return needLink(row.need);
  if (row.kind === "chat") return needLink({ ...row, item: null });
  if (row.kind === "hotfix")
    return { href: ticketHref(row.ticket.app, row.ticket.id), label: "Open ticket" };
  const items = new Set(row.chat.asks.map((ask) => ask.item.number));
  const first = row.chat.asks[0];
  if (!first) return null;
  // Questions on more than one item open the chat, where all of them are.
  return needLink({ ...first, item: items.size === 1 ? first.item : null });
}
