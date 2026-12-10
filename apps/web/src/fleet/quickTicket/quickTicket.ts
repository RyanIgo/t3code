/**
 * Fleet fork: Quick Add ticket. A ticket is filed on its repo page on the hub; "Open and start"
 * also starts its agent chat in that repo's T3 project with the start line already sent.
 */
export const TICKET_TYPES = [
  { id: "hotfix", label: "Hot fix", hint: "Broken in production" },
  { id: "question", label: "Question", hint: "Answer them" },
  { id: "issue", label: "Issue", hint: "Reproduce, fix or file" },
  { id: "request", label: "Request", hint: "Small ask" },
] as const;
export type TicketType = (typeof TICKET_TYPES)[number]["id"];

/** A ticket's status as the repo page names it. */
export const TICKET_STATE: Record<string, string> = {
  open: "Open",
  working: "Agent working",
  you: "Waiting on you",
  them: "Waiting on them",
  closed: "Closed",
};

export const CHANNELS = [
  { id: "teams", label: "Teams" },
  { id: "email", label: "Email" },
  { id: "app", label: "The app's feedback" },
  { id: "phone", label: "Phone" },
] as const;
export type Channel = (typeof CHANNELS)[number]["id"];

export interface HubRepo {
  readonly app: string;
  /** GitHub owner/name, when the repo page has one; needed to start an agent. */
  readonly repo: string | null;
}

export function parseHubRepos(body: unknown): ReadonlyArray<HubRepo> {
  const projects = (body as { projects?: unknown } | null)?.projects;
  if (!Array.isArray(projects)) return [];
  return projects.flatMap((entry) => {
    const app = typeof entry?.app === "string" ? entry.app : "";
    if (!app) return [];
    const repo = typeof entry.repo === "string" && entry.repo.includes("/") ? entry.repo : null;
    return [{ app, repo }];
  });
}

/** owner/name as the prompt-link matcher wants it. */
/**
 * The repo a new ticket is for: the one picked in the form, else the repo page it was opened from
 * (#56), once the hub's repo list has it.
 */
export function ticketRepo(
  repos: ReadonlyArray<HubRepo>,
  picked: HubRepo | null,
  presetApp: string | undefined,
): HubRepo | null {
  return picked ?? repos.find((repo) => repo.app === presetApp) ?? null;
}

export function repoParts(repo: string): { owner: string; name: string } | null {
  const [owner, name, ...rest] = repo.split("/");
  return owner && name && rest.length === 0 ? { owner, name } : null;
}

/** The first message of a ticket's agent chat; the same line the repo page copies. */
export function ticketStartLine(ticket: {
  readonly id: string;
  readonly app: string;
  readonly type: TicketType;
  readonly title: string;
  /** Hub picture ids sent with it (#2), and the hub's origin to link them from. */
  readonly images?: ReadonlyArray<string>;
  readonly origin?: string;
}): string {
  const type = TICKET_TYPES.find((entry) => entry.id === ticket.type)?.label ?? ticket.type;
  const line = `Ticket ${ticket.id} on ${ticket.app} (${type}): ${ticket.title}. Take it with \`node ~/.claude/skills/dev-desk/desk.mjs ticket take ${ticket.id}\`, then follow "Tickets" in the dev-desk skill.`;
  const images = ticket.images ?? [];
  if (images.length === 0) return line;
  const base = ticket.origin ?? "";
  return `${line}\nPictures sent with it: ${images.map((id) => `${base}/fleet/workpages/images/${id}`).join(" ")}`;
}
