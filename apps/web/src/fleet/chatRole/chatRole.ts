import type { ChatRoleType, RepoPage } from "../phoneRepos/phoneReposData";

/**
 * Fleet fork (#16): a chat's role on its repo — one of the repo's three agents, a ticket's chat,
 * or a plain chat — read from the repo page, and the choices the role dropdown offers.
 */
export interface ChatRole {
  /** The agent type, or null for a plain or ticket chat. */
  readonly role: ChatRoleType | null;
  /** The ticket this chat works on, when it is a ticket's chat. */
  readonly ticket: { readonly id: string; readonly title: string } | null;
}

export const ROLE_CHOICES: ReadonlyArray<{ readonly role: ChatRoleType; readonly label: string }> =
  [
    { role: "frontend", label: "Front-end" },
    { role: "developer", label: "Developer" },
    { role: "maintenance", label: "Maintenance" },
    { role: "support", label: "Support (short-term)" },
  ];

export function chatRoleOf(page: RepoPage, threadId: string): ChatRole {
  const agent = page.roster.find((entry) => entry.chats.some((chat) => chat.threadId === threadId));
  // A closed ticket's chat is a plain chat again.
  const ticket =
    page.tickets.find((entry) => entry.agent === threadId && entry.state !== "closed") ??
    page.otherChats?.find((chat) => chat.threadId === threadId)?.ticket ??
    null;
  const support = page.support?.some((chat) => chat.threadId === threadId) === true;
  return {
    role: agent?.role ?? (support ? "support" : null),
    ticket: ticket ? { id: ticket.id, title: ticket.title } : null,
  };
}

/** What the dropdown's "not an agent" choice reads for this chat. */
export const plainLabel = (role: ChatRole) => (role.ticket ? "Ticket chat" : "Plain chat");

/** The line beside the dropdown: why this chat isn't one of the agents, or nothing. */
export const roleHint = (role: ChatRole): string | null =>
  role.role !== null
    ? null
    : role.ticket
      ? `ticket: ${role.ticket.title}`
      : "not one of the repo's agents";
