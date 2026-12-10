/**
 * Fleet fork (#95): one address per repo page, `/repos/<name>[/tickets/<id>]`. The name is the
 * GitHub repo's (stable when a page is retitled), else the title in lower case with dashes. Every
 * older repo address forwards here so bookmarks and past links still land.
 */

/** Release flag of Work Item #95 (Simplify homes, repo links and agent questions). */
export const REPO_ADDRESS_FLAG = "b01e1da62773";

/** What a repo page is known by: its title, and its GitHub repo ("owner/name") when set. */
export interface RepoNaming {
  readonly app: string;
  readonly repo?: string | null | undefined;
}

/** A page title as an address word: lower case, runs of anything else as one dash. */
export const nameFromTitle = (app: string): string =>
  app
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The GitHub repo's own name from "owner/name" (or a full URL), lower case; null if none. */
export function nameFromRepo(repo: string | null | undefined): string | null {
  const name = repo
    ?.trim()
    .replace(/\.git$/, "")
    .replace(/\/+$/, "")
    .split("/")
    .pop()
    ?.toLowerCase();
  return name && /^[\w.-]+$/.test(name) ? name : null;
}

/** The name in a repo page's address. */
export const repoName = (page: RepoNaming): string =>
  nameFromRepo(page.repo) ?? (nameFromTitle(page.app) || "repo");

/** The address for a name, with a ticket ("all" for the list) open when given. */
export const repoAddress = (name: string, ticket?: string | null): string =>
  `/repos/${encodeURIComponent(name)}${ticket ? `/tickets/${encodeURIComponent(ticket)}` : ""}`;

/** A repo page's address by its title, from the pages the hub lists (title fallback if unlisted). */
export function repoAddressOf(
  repos: ReadonlyArray<RepoNaming>,
  app: string,
  ticket?: string | null,
): string {
  const page = repos.find((entry) => entry.app === app) ?? { app };
  return repoAddress(repoName(page), ticket);
}

/**
 * The page an address name opens: its GitHub name first, then a title's dashed form, then the
 * exact title (so a hand-typed `/repos/Precon` lands too). Null when no listed page matches.
 */
export function appForName(repos: ReadonlyArray<RepoNaming>, name: string): string | null {
  const wanted = name.toLowerCase();
  return (
    repos.find((page) => nameFromRepo(page.repo) === wanted)?.app ??
    repos.find((page) => nameFromTitle(page.app) === wanted)?.app ??
    repos.find((page) => page.app.toLowerCase() === wanted)?.app ??
    null
  );
}

/** The parts of a `/hub/<page>` address an older repo link used. */
export interface LegacyRepoSearch {
  readonly path?: string;
  readonly open?: string;
  readonly ticket?: string;
  /** "classic": the hub's own older repo page; it forwards like the rest. */
  readonly view?: string;
}

/**
 * The repo page (and ticket) an older address opened, or null when it isn't a repo link:
 * `/hub/repos?path=/fleet/project?app=X[#ticket-y][&ticket=y][&view=classic]` and
 * `/hub/overview?open=repo:X`.
 */
export function legacyRepoLink(
  page: string,
  search: LegacyRepoSearch,
): { readonly app: string; readonly ticket: string | null } | null {
  if (page === "overview") {
    const open = search.open ?? "";
    const app = open.startsWith("repo:") ? open.slice("repo:".length) : "";
    return app ? { app, ticket: null } : null;
  }
  if (page !== "repos" || !search.path?.startsWith("/fleet/project?")) return null;
  const [query = "", hash = ""] = search.path.slice("/fleet/project?".length).split("#");
  const app = new URLSearchParams(query).get("app");
  if (!app) return null;
  const fromHash = /^ticket-([\w-]{1,40})$/.exec(hash)?.[1] ?? null;
  return { app, ticket: search.ticket ?? fromHash };
}

/** The hub's older repo page address, for builds where the flag is off. */
export const legacyRepoHref = (app: string, ticket?: string | null): string =>
  `/hub/repos?path=${encodeURIComponent(`/fleet/project?app=${encodeURIComponent(app)}`)}${
    ticket ? `&ticket=${encodeURIComponent(ticket)}` : ""
  }`;
