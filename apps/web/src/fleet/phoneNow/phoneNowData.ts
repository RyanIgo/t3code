import { Option, Schema } from "effect";

import { createHubResource } from "../hubResource";
import { type Need, NeedSchema } from "../needs/needsData";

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
const Hotfix = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  title: Schema.String,
  who: Schema.NullOr(Schema.String),
  state: Schema.String,
  waitingFor: Schema.NullOr(Schema.String),
  at: Schema.String,
});
const ToTest = Schema.Struct({ id: Schema.String, ...Where, item: ItemRef, toTest: Schema.Number });
const PhoneNow = Schema.Struct({
  needs: Schema.Array(NeedSchema),
  snoozed: Schema.Number,
  snoozedNeeds: Schema.Array(SnoozedNeed),
  asks: Schema.Array(Ask),
  hotfixes: Schema.Array(Hotfix),
  toTest: Schema.Array(ToTest),
});
export type PhoneNow = typeof PhoneNow.Type;
export type Ask = typeof Ask.Type;
export type SnoozedNeed = typeof SnoozedNeed.Type;
export type Hotfix = typeof Hotfix.Type;

const EMPTY: PhoneNow = {
  needs: [],
  snoozed: 0,
  snoozedNeeds: [],
  asks: [],
  hotfixes: [],
  toTest: [],
};
const decode = Schema.decodeUnknownOption(PhoneNow);
const resource = createHubResource(
  "/fleet/phone-now",
  (body) => Option.getOrElse(decode(body), () => EMPTY),
  EMPTY,
  15_000,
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
