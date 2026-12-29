import type { WorkItem } from "../workItems/workItems";
import type { AgentStatus } from "../agentStatus";
import type { AgentGlance } from "./repoGlance.logic";

/**
 * Fleet fork: what an agent's or a ticket's card on the repo page says: one status, a
 * one-line summary a manager reads, and when it was last active. Derived from what the hub
 * already has (the chat's state and lines, the ticket, the chat's Work Items); no model call.
 */
export type CardStatus = "you" | "test" | "working" | "idle";

export const CARD_STATUS: Record<CardStatus, string> = {
  you: "Waiting on you",
  test: "Ready to test",
  working: "Working on feedback",
  idle: "Idle",
};

export interface CardInput {
  /** The chat's state as its machine reports it ("waiting", "working", "idle"…); null with no chat. */
  readonly chatState: string | null;
  /** What the chat says it waits on, is on, and does next. */
  readonly waitingFor: string | null;
  readonly on: string | null;
  readonly next: string | null;
  readonly ask: string | null;
  /** A ticket's own state ("you", "working", "them", "open"); null for an agent. */
  readonly ticketState: string | null;
  /** A ticket's "the issue" summary, the fallback line when its chat says nothing. */
  readonly ticketIssue: string | null;
  readonly glance: AgentGlance | null;
  /**
   * Its part of the one waiting-on-you list, when that list is on: then only its entries put the
   * card on Rigo (not the chat saying it waits, not the ticket's state).
   */
  readonly listed?: {
    readonly asks: number;
    readonly tests: number;
    /** The first entry to answer, approve or fix, in its own words. */
    readonly first: string | null;
  };
}

/** Rows of Needs you that are only checks to test (Ready to test, not a question or a block). */
const onlyTesting = (glance: AgentGlance) =>
  glance.needsYou.filter(
    (row) =>
      row.kind === "item" &&
      row.item !== null &&
      row.question === null &&
      row.item.block === null &&
      row.item.summary.toTest > 0,
  );

/** Waiting on you beats Ready to test beats Working beats Idle: Rigo's own move shows first. */
export function cardStatus(input: CardInput): CardStatus {
  const { glance, listed } = input;
  if (listed) {
    if (listed.asks > 0) return "you";
    if (listed.tests > 0 || (glance?.counts.test ?? 0) > 0) return "test";
    return isWorking(input) ? "working" : "idle";
  }
  const testing = glance ? onlyTesting(glance) : [];
  const asked = glance ? glance.needsYou.length - testing.length : 0;
  if (input.chatState === "waiting" || input.ticketState === "you" || asked > 0) return "you";
  if (testing.length > 0 || (glance?.counts.test ?? 0) > 0) return "test";
  return isWorking(input) ? "working" : "idle";
}

const isWorking = (input: CardInput) =>
  input.chatState === "working" ||
  input.ticketState === "working" ||
  (input.glance?.counts.agent ?? 0) > 0 ||
  (input.glance?.helpers.some((row) => !row.waiting) ?? false);

const numbered = (number: number | null, title: string) => (number ? `#${number} ${title}` : title);

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The card's one line, in the chat's or the item's own words. */
export function cardSummary(input: CardInput, status: CardStatus): string {
  const { glance } = input;
  if (status === "you" && input.listed?.first) return input.listed.first;
  if (status === "you") {
    const testing = glance ? onlyTesting(glance) : [];
    const top = glance?.needsYou.find((row) => !testing.includes(row)) ?? null;
    if (top) return `${numbered(top.number, top.title)}: ${top.detail ?? "your move"}`;
    return input.ask ?? input.waitingFor ?? "Waiting on you in its chat.";
  }
  if (status === "test") {
    const checks = glance
      ? glance.needsYou.reduce((sum, row) => sum + (row.item?.summary.toTest ?? 0), 0)
      : 0;
    const first = glance?.needsYou[0] ?? null;
    const what = first ? `: ${numbered(first.number, first.title)}` : "";
    return checks > 0
      ? `${plural(checks, "check")} ready on the preview${what}`
      : `Ready for you on the preview${what}`;
  }
  if (status === "working")
    return (
      glance?.onNow ?? input.on ?? glance?.helpers[0]?.detail ?? input.ticketIssue ?? "Working."
    );
  if (glance && glance.open > 0) return `${plural(glance.open, "open item")}. Nothing for you.`;
  return input.next ?? input.ticketIssue ?? "Nothing for you.";
}

/** The newest moment it moved: a check-in, an item change, the ticket. */
export function lastActive(
  items: ReadonlyArray<Pick<WorkItem, "updatedAt">>,
  others: ReadonlyArray<string | null | undefined>,
): string | null {
  const times = [...items.map((item) => item.updatedAt), ...others].filter(
    (at): at is string => typeof at === "string" && !Number.isNaN(Date.parse(at)),
  );
  if (times.length === 0) return null;
  return times.reduce((newest, at) => (Date.parse(at) > Date.parse(newest) ? at : newest));
}

/**
 * Which line a card shows under the one agent status. Checks to test still say so (they show
 * as chips, not as Rigo's move); Working comes only from its chat, never from items with the agent.
 */
export const summaryStatus = (one: AgentStatus, tests: number): CardStatus =>
  one === "you" ? "you" : one === "working" ? "working" : tests > 0 ? "test" : "idle";
