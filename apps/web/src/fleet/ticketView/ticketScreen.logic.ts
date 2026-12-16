import type { RepoTicket } from "../phoneRepos/phoneReposData";
import type { WorkItem } from "../workItems/workItems";
import { clipWords, type WaitingAsk } from "./waiting.logic";

/** The release flag for the one ticket screen. */
export const TICKET_SCREEN_FLAG = "4abcd79b80d9";

/** The ticket in three lines: what was asked, where it stands, what's next. */
export interface TicketLines {
  readonly asked: string;
  readonly stands: string;
  readonly next: string;
}

/**
 * The agent keeps the three lines. A ticket without them says only what is on record: the issue
 * summary or the first words written down, the latest step, and to ask the agent what's next.
 */
export function ticketLines(
  ticket: Pick<RepoTicket, "summary" | "messages" | "steps" | "state" | "outcome">,
  asks: ReadonlyArray<WaitingAsk>,
): TicketLines {
  const { summary } = ticket;
  const said = ticket.messages?.find((message) => message.from === "them")?.text;
  const closed = ticket.state === "closed";
  const first = asks[0];
  return {
    asked:
      summary?.asked ?? summary?.issue ?? (said ? clipWords(said, 240) : "Not written down yet."),
    stands: closed
      ? `Closed: ${ticket.outcome ?? "done"}`
      : (summary?.stands ?? ticket.steps?.at(-1)?.text ?? "No steps logged yet."),
    next: closed
      ? "Nothing. The ticket is closed."
      : (summary?.next ??
        (first
          ? `Your ${first.kind === "test" ? "test" : first.kind === "question" ? "answer" : "move"} above.`
          : "Ask the agent: it hasn't written what's next.")),
  };
}

export interface TalkEntry {
  readonly id: string;
  readonly who: "agent" | "you" | "decided";
  readonly at: string;
  readonly text: string;
}

/** A chat message, as much of it as the conversation needs. */
export interface ChatWords {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly at: string;
  readonly runId: string | null;
  /** Written by Rigo, not sent in by another chat, a schedule or the hub. */
  readonly own: boolean;
}

/**
 * A ticket's conversation, oldest first: what Rigo wrote, the agent's last word in each run (not
 * its running commentary), and every decision on the chat's items. With the chat out of reach
 * (`words` null) the notes on its items stand in.
 */
export function conversation(
  words: ReadonlyArray<ChatWords> | null,
  items: ReadonlyArray<WorkItem>,
): ReadonlyArray<TalkEntry> {
  const comments = items.flatMap((item) => item.comments);
  const entries: TalkEntry[] = comments
    .filter((comment) => comment.kind === "decided")
    .map(({ id, at, text }) => ({ id, who: "decided", at, text }));
  if (words === null)
    entries.push(
      ...comments
        .filter((comment) => comment.kind === "note" && comment.text.trim() !== "")
        .map(({ id, at, text, by }) => ({
          id,
          who: by === "agent" ? ("agent" as const) : ("you" as const),
          at,
          text,
        })),
    );
  else
    words.forEach((word, index) => {
      if (word.text.trim() === "" || word.role === "system") return;
      if (word.role === "user") {
        if (word.own) entries.push({ id: word.id, who: "you", at: word.at, text: word.text });
        return;
      }
      const later = words
        .slice(index + 1)
        .some(
          (next) =>
            next.role === "assistant" &&
            next.runId !== null &&
            next.runId === word.runId &&
            next.text.trim() !== "",
        );
      if (!later) entries.push({ id: word.id, who: "agent", at: word.at, text: word.text });
    });
  return entries.toSorted((a, b) => a.at.localeCompare(b.at));
}

/** Folded, the conversation is the last decision, the agent's last message and any reply since. */
export function latestTalk(entries: ReadonlyArray<TalkEntry>): ReadonlyArray<TalkEntry> {
  const agent = entries.findLastIndex((entry) => entry.who === "agent");
  const keep = new Set([
    entries.findLastIndex((entry) => entry.who === "decided"),
    agent,
    entries.findLastIndex((entry, index) => entry.who === "you" && index > agent),
  ]);
  return entries.filter((_, index) => keep.has(index));
}

/** Whether a chat address names a Work Item or panel, which then shows in the ticket's place. */
export function namesItem(searchStr: string): boolean {
  const params = new URLSearchParams(searchStr);
  return params.has("item") || params.has("items") || params.has("panel");
}

/** The open ticket a chat works on (the rule chatTicketOf shows by), as the repo page has it. */
export const chatTicketRow = (
  page: { readonly tickets: ReadonlyArray<RepoTicket> } | null,
  threadId: string,
): RepoTicket | null =>
  page?.tickets.find((ticket) => ticket.agent === threadId && ticket.state !== "closed") ?? null;
