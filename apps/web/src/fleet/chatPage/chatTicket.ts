import type { Hotfix } from "../needs/needsData";
import { type RepoPage, repoTicketView } from "../phoneRepos/phoneReposData";
import { TICKET_STATE, TICKET_TYPES } from "../quickTicket/quickTicket";
import { repoHref } from "../fleetLinks";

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
  /** #99: what the shared ticket view (TicketDetails) shows: summaries, what was said, steps. */
  readonly details: Hotfix;
}

/**
 * The open ticket this chat works on, matched the way the hub's sidebar puts a chat in Tickets
 * (the ticket's agent is this chat); a closed ticket's chat is a plain chat again.
 */
export function chatTicketOf(
  page: Pick<RepoPage, "tickets">,
  threadId: string,
  /** #95: the repo page address builder (useRepoLinks().href) so the ticket link uses /repos/<name>. */
  href: (app: string, ticket: string) => string = repoHref,
): ChatTicket | null {
  const ticket = page.tickets.find((entry) => entry.agent === threadId && entry.state !== "closed");
  if (!ticket) return null;
  return {
    id: ticket.id,
    type: TICKET_TYPES.find((entry) => entry.id === ticket.type)?.label ?? ticket.type,
    title: ticket.title,
    who: ticket.who,
    askedAt: ticket.createdAt,
    status: TICKET_STATE[ticket.state] ?? ticket.state,
    href: href(ticket.app, ticket.id),
    details: repoTicketView(ticket),
  };
}

/**
 * #62: where a ticket chat's ticket shows on a computer: at the top of T3's details box, in the
 * box's place, at the top of the surface panel, in its own column beside the chat, or behind a
 * chip in the line under the top bar.
 */
export type ChatTicketPlacement = "none" | "details" | "column" | "panel" | "aside" | "chip";

/**
 * The ticket stays on screen whatever is open beside the chat. Only a window T3 itself treats as
 * narrow (its surface panel becomes a sheet) gets the chip; a side panel being open never does.
 */
export function chatTicketPlacement(input: {
  readonly isTicketChat: boolean;
  /** T3's narrow layout, where the surface panel is a sheet over the chat. */
  readonly narrowWindow: boolean;
  /** The surface panel (Browser, Terminal, Files, Diff, Side chat) is open beside the chat. */
  readonly surfacePanelOpen: boolean;
  /** T3's details box: beside the chat ("inline") or a pop-up ("popover"). */
  readonly detailsMode: "inline" | "popover";
  readonly detailsOpen: boolean;
}): ChatTicketPlacement {
  if (!input.isTicketChat) return "none";
  if (input.narrowWindow) return "chip";
  if (input.detailsMode === "inline") return input.detailsOpen ? "details" : "column";
  return input.surfacePanelOpen ? "panel" : "aside";
}

/** #62: which of the line's lower-priority parts fit, dropped in this order as it narrows. */
export interface RepoLineParts {
  readonly status: boolean;
  readonly who: boolean;
  readonly workItems: boolean;
}

/** The line's own width in px; the ticket title takes what is left and truncates. */
export function repoLineParts(width: number, isTicketChat: boolean): RepoLineParts {
  if (!isTicketChat) return { status: true, who: true, workItems: width >= 420 };
  return { status: width >= 860, who: width >= 720, workItems: width >= 580 };
}
