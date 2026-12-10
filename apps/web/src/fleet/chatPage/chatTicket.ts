import type { RepoPage } from "../phoneRepos/phoneReposData";
import { TICKET_STATE, TICKET_TYPES } from "../quickTicket/quickTicket";
import { repoHref } from "../fleetLinks";

/** #62: what a ticket chat's top line says about the ticket it was started for. */
export interface ChatTicket {
  readonly id: string;
  /** "Hot fix", "Issue", "Question" or "Request", as the hub names it. */
  readonly type: string;
  readonly title: string;
  readonly who: string | null;
  readonly status: string;
  /** The ticket on its repo page, the same address Home's "Open ticket" uses. */
  readonly href: string;
}

/**
 * The open ticket this chat works on, matched the way the hub's sidebar puts a chat in Tickets
 * (the ticket's agent is this chat); a closed ticket's chat is a plain chat again.
 */
export function chatTicketOf(page: Pick<RepoPage, "tickets">, threadId: string): ChatTicket | null {
  const ticket = page.tickets.find((entry) => entry.agent === threadId && entry.state !== "closed");
  if (!ticket) return null;
  return {
    id: ticket.id,
    type: TICKET_TYPES.find((entry) => entry.id === ticket.type)?.label ?? ticket.type,
    title: ticket.title,
    who: ticket.who,
    status: TICKET_STATE[ticket.state] ?? ticket.state,
    href: repoHref(ticket.app, ticket.id),
  };
}
