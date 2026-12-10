import type { RepoPage } from "../phoneRepos/phoneReposData";
import { TICKET_STATE, TICKET_TYPES } from "../quickTicket/quickTicket";
import { repoHref } from "../fleetLinks";

/** How many of a ticket's latest notes its chat's panel shows. */
const CHAT_TICKET_NOTES = 4;

export interface ChatTicketNote {
  /** "Update" for its agent's steps, else who said it. */
  readonly from: string;
  readonly text: string;
  readonly at: string;
}

/** #62: what a ticket chat's top line and right-hand panel say about the ticket it was started for. */
export interface ChatTicket {
  readonly id: string;
  /** "Hot fix", "Issue", "Question" or "Request", as the hub names it. */
  readonly type: string;
  readonly title: string;
  readonly who: string | null;
  /** When it was asked, for "asked 3 h ago". */
  readonly askedAt: string;
  readonly status: string;
  /** The ticket on its repo page, the same address Home's "Open ticket" uses. */
  readonly href: string;
  readonly issue: string | null;
  readonly resolution: string | null;
  readonly procore: string | null;
  /** Its latest updates and what was said, newest first. */
  readonly notes: ReadonlyArray<ChatTicketNote>;
}

const text = (value: string | null | undefined) => value?.trim() || null;

/**
 * The open ticket this chat works on, matched the way the hub's sidebar puts a chat in Tickets
 * (the ticket's agent is this chat); a closed ticket's chat is a plain chat again.
 */
export function chatTicketOf(page: Pick<RepoPage, "tickets">, threadId: string): ChatTicket | null {
  const ticket = page.tickets.find((entry) => entry.agent === threadId && entry.state !== "closed");
  if (!ticket) return null;
  const who = ticket.who ?? "Them";
  const notes = [
    ...(ticket.steps ?? []).map((step) => ({ from: "Update", text: step.text, at: step.at })),
    // Drafted replies are retired; what was sent and what they said stay.
    ...(ticket.messages ?? [])
      .filter((message) => message.from !== "draft")
      .map((message) => ({
        from: message.from === "them" ? who : "Sent",
        text: message.text,
        at: message.at,
      })),
  ]
    .filter((note) => note.text.trim())
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, CHAT_TICKET_NOTES);
  return {
    id: ticket.id,
    type: TICKET_TYPES.find((entry) => entry.id === ticket.type)?.label ?? ticket.type,
    title: ticket.title,
    who: ticket.who,
    askedAt: ticket.createdAt,
    status: TICKET_STATE[ticket.state] ?? ticket.state,
    href: repoHref(ticket.app, ticket.id),
    issue: text(ticket.summary?.issue),
    resolution: text(ticket.summary?.resolution),
    procore: text(ticket.summary?.procore),
    notes,
  };
}
