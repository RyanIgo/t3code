/**
 * Fleet fork: the cache keys of the hub's screens, and which keys a change on the hub makes stale.
 * Every key starts with "hub", so invalidating ["hub"] re-reads them all.
 */
export type HubKey = readonly string[];

export const ALL_HUB: HubKey = ["hub"];

export const hubKeys = {
  all: ALL_HUB,
  workitems: (thread?: string): HubKey =>
    thread === undefined ? ["hub", "workitems"] : ["hub", "workitems", thread],
  needs: ["hub", "needs"] as HubKey,
  sidebar: ["hub", "sidebar"] as HubKey,
  home: ["hub", "home"] as HubKey,
  itemsHome: ["hub", "items-home"] as HubKey,
  projects: ["hub", "projects"] as HubKey,
  project: (app?: string): HubKey =>
    app === undefined ? ["hub", "project"] : ["hub", "project", app],
  tickets: (app?: string): HubKey =>
    app === undefined ? ["hub", "tickets"] : ["hub", "tickets", app],
  records: (app?: string): HubKey =>
    app === undefined ? ["hub", "records"] : ["hub", "records", app],
  pins: ["hub", "pins"] as HubKey,
  nav: ["hub", "nav"] as HubKey,
  updates: ["hub", "updates"] as HubKey,
  whoami: ["hub", "whoami"] as HubKey,
  status: ["hub", "status"] as HubKey,
} as const;

const FIXED: Record<string, HubKey> = {
  "/fleet/needs": hubKeys.needs,
  "/fleet/sidebar": hubKeys.sidebar,
  "/fleet/home": hubKeys.home,
  "/fleet/items-home": hubKeys.itemsHome,
  "/fleet/projects": hubKeys.projects,
  "/fleet/tickets": hubKeys.tickets(),
  "/fleet/records": hubKeys.records(),
  "/fleet/pins": hubKeys.pins,
  "/fleet/nav": hubKeys.nav,
  "/fleet/updates": hubKeys.updates,
  "/fleet/whoami": hubKeys.whoami,
  "/fleet/status": hubKeys.status,
};

/** The key of a hub GET path; a path with no screen key of its own gets ["hub", "path", path]. */
export function keyForPath(path: string): HubKey {
  const [pathname = path, search = ""] = path.split("?");
  const fixed = FIXED[pathname];
  if (fixed !== undefined) return fixed;
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "fleet" && parts[1] === "projects" && parts[2] !== undefined) {
    if (parts.length === 3) return hubKeys.project(parts[2]);
    if (parts.length === 4 && parts[3] === "tickets") return hubKeys.tickets(parts[2]);
  }
  if (parts[0] === "fleet" && parts[1] === "workitems") {
    const thread = parts[2] ?? new URLSearchParams(search).get("thread") ?? undefined;
    return hubKeys.workitems(thread);
  }
  return ["hub", "path", path];
}

/** One change on the hub: the SSE `changes` event, or a legacy topic as `{ resource }`. */
export interface HubChange {
  readonly resource: string;
  readonly id?: string | undefined;
  readonly op?: string | undefined;
  readonly thread?: string | undefined;
  readonly app?: string | undefined;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** A `changes` event's data, or null when it isn't one. */
export function parseHubChange(raw: unknown): HubChange | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const resource = text(record.resource);
  if (resource === undefined) return null;
  return {
    resource,
    id: text(record.id),
    op: text(record.op),
    thread: text(record.thread),
    app: text(record.app),
  };
}

const PAGE_SECTIONS = new Set(["backlog", "tickets", "projects", "apps", "pages"]);
const PIN_SECTIONS = new Set(["pins", "asksReminded", "phoneSnoozes", "computerReminders"]);

/** The keys a change makes stale; anything not known re-reads every hub screen. */
export function keysFor(change: HubChange): HubKey[] {
  switch (change.resource) {
    case "item":
    case "comment":
    case "chat":
      return [
        hubKeys.workitems(change.thread),
        hubKeys.needs,
        hubKeys.itemsHome,
        hubKeys.sidebar,
        hubKeys.home,
      ];
    case "status":
      // The Work Items home and repo home show which helpers are running, so they re-read too;
      // the hub status carries whether saves are refused (the read-only banner).
      return [
        hubKeys.sidebar,
        hubKeys.needs,
        hubKeys.workitems(),
        hubKeys.itemsHome,
        hubKeys.home,
        hubKeys.status,
      ];
    case "entry":
      return keysForEntry(change);
    default:
      return [ALL_HUB];
  }
}

function keysForEntry(change: HubChange): HubKey[] {
  const id = change.id ?? "";
  const slash = id.indexOf("/");
  const section = slash === -1 ? id : id.slice(0, slash);
  const rest = slash === -1 ? undefined : text(id.slice(slash + 1));
  if (PAGE_SECTIONS.has(section)) {
    return [hubKeys.project(change.app), hubKeys.projects, hubKeys.tickets(), hubKeys.home];
  }
  if (section === "work") {
    return [hubKeys.sidebar, hubKeys.needs, hubKeys.workitems(rest ?? change.thread)];
  }
  if (section === "records") return [hubKeys.records(), hubKeys.project(change.app)];
  if (PIN_SECTIONS.has(section)) return [hubKeys.pins, hubKeys.needs];
  return [ALL_HUB];
}
