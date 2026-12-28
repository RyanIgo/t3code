import type { HubStreamEvent } from "./hubEvents";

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
  chatArtifacts: (thread?: string): HubKey =>
    thread === undefined ? ["hub", "chat-artifacts"] : ["hub", "chat-artifacts", thread],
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
  if (pathname === "/fleet/chat-artifacts")
    return hubKeys.chatArtifacts(new URLSearchParams(search).get("thread") ?? undefined);
  return ["hub", "path", path];
}

/** One change on the hub: the SSE `changes` event, or a legacy topic as `{ resource }`. */
export interface HubChange {
  readonly resource: string;
  readonly id?: string | undefined;
  readonly op?: string | undefined;
  readonly thread?: string | undefined;
  readonly app?: string | undefined;
  /** The hub's notes version after the save (matches the save's `desknotes` event). */
  readonly rev?: number | undefined;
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
    rev: typeof record.rev === "number" ? record.rev : undefined,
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
      // the hub status carries whether saves are refused (the read-only banner). A page or doc
      // published or edited also announces itself here, so a chat's pages and doc re-read.
      return [
        hubKeys.chatArtifacts(),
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

/**
 * What a burst of stream events changed. Each save sends `desknotes`, one `changes` event
 * per row and a `status` marked as the save's; the rows say exactly what changed, so the other two
 * add nothing. `everything` is a reconnect, a resync, a row this can't read, or a save whose rows
 * never came (an older hub).
 */
export interface HubBurst {
  readonly everything: boolean;
  /** A chat changed state on a machine (not a save): who is running, the counts. */
  readonly status: boolean;
  readonly changes: readonly HubChange[];
}

/** The notes version an event names (`desknotes`, `hello`), or null. */
export const versionOf = (data: unknown): number | null => {
  const version = (data as { version?: unknown } | null)?.version;
  return typeof version === "number" ? version : null;
};
const causeOf = (data: unknown): unknown => (data as { cause?: unknown } | null)?.cause;

export function burstOf(events: readonly HubStreamEvent[]): HubBurst {
  let everything = false;
  let status = false;
  const changes: HubChange[] = [];
  const saves: Array<number | null> = [];
  const revs = new Set<number>();
  for (const event of events) {
    switch (event.topic) {
      case "hello":
        everything = true;
        break;
      case "desknotes":
        saves.push(versionOf(event.data));
        break;
      case "status":
        if (causeOf(event.data) !== "save") status = true;
        break;
      case "changes": {
        const change = parseHubChange(event.data);
        if (change === null || change.resource === "all") everything = true;
        else {
          changes.push(change);
          if (change.rev !== undefined) revs.add(change.rev);
        }
        break;
      }
    }
  }
  if (saves.some((version) => version === null || !revs.has(version))) everything = true;
  return { everything, status, changes };
}

/** The keys a burst makes stale. */
export function keysForBurst(burst: HubBurst): HubKey[] {
  if (burst.everything) return [ALL_HUB];
  const keys = burst.changes.flatMap(keysFor);
  if (burst.status) keys.push(...keysFor({ resource: "status" }));
  return keys;
}

/**
 * Whether a burst changes what one chat's Work Items read shows. `seenRev` is the notes
 * version that read already reflects (its x-hub-rev), so a chat's own save isn't read twice.
 */
export function burstTouchesChat(
  burst: HubBurst,
  thread: string,
  app: string | null,
  seenRev: number | null,
): boolean {
  if (burst.everything || burst.status) return true;
  return burst.changes.some((change) => {
    if (seenRev !== null && change.rev !== undefined && change.rev <= seenRev) return false;
    if (change.thread === thread) return true;
    if (change.resource !== "entry") return false;
    const id = change.id ?? "";
    // The work section itself (no chat named), or the chat's repo page: its name and agents.
    if (id === "work") return true;
    return app !== null && change.app === app;
  });
}
