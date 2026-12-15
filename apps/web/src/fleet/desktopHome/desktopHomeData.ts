import type { NeedType } from "../needs/needsData";
import { typeGroups } from "../needs/needTypes";
import { type ToTestRow, toTestByChat, type UrgentRow } from "../phoneNow/phoneNowData";
import type { ItemsHomeView } from "../home/itemsHomeData";
import { type Agent, agentChat, agentLook, type HomeRepo } from "../phoneRepos/phoneReposData";
import { crewKind, crewText } from "../sidebar/repoAgentCards.logic";
import { sentences } from "../phoneRepos/steer";

/**
 * Fleet fork (#11): the desktop home's rules, kept pure so they can be tested on real shapes.
 * For you (what only Rigo can unblock), Repos busiest first, Agents at work, and the one Steer box
 * that can steer several repos at once.
 */

/**
 * What the desktop home shows on its right (#11 pass 3), kept in the address so a link opens it
 * and Back steps out of it: a For-you row's sheet, a chat's Work Items (with an item open), a repo,
 * Steer, or a new ticket. Nothing open is the calm summary.
 */
export type HomeOpen =
  | { readonly kind: "row"; readonly key: string }
  | {
      readonly kind: "items";
      readonly threadId: string;
      readonly environmentId: string | null;
      readonly item: number | null;
    }
  | { readonly kind: "repo"; readonly app: string }
  | { readonly kind: "steer"; readonly app: string | null }
  | { readonly kind: "ticket" };

/** The address's part of the home: `open`, and for Work Items `thread`, `env`, `item`. */
export interface HomeOpenSearch {
  readonly open?: string;
  readonly thread?: string;
  readonly env?: string;
  readonly item?: number;
}

const ROW_KINDS = ["need", "asks", "chat", "hotfix"];

/** Reads what the address opens; null for the summary or an address it doesn't know. */
export function parseHomeOpen(search: HomeOpenSearch): HomeOpen | null {
  const open = search.open;
  if (!open) return null;
  if (open === "ticket") return { kind: "ticket" };
  if (open === "steer") return { kind: "steer", app: null };
  if (open === "items")
    return search.thread
      ? {
          kind: "items",
          threadId: search.thread,
          environmentId: search.env ?? null,
          item: search.item ?? null,
        }
      : null;
  const colon = open.indexOf(":");
  const kind = colon > 0 ? open.slice(0, colon) : "";
  const rest = open.slice(colon + 1);
  if (!rest) return null;
  if (kind === "repo") return { kind: "repo", app: rest };
  if (kind === "steer") return { kind: "steer", app: rest };
  if (ROW_KINDS.includes(kind)) return { kind: "row", key: open };
  return null;
}

/** The address for what the home shows; the summary has none. */
export function homeOpenSearch(open: HomeOpen | null): HomeOpenSearch {
  if (!open) return {};
  switch (open.kind) {
    case "row":
      return { open: open.key };
    case "items":
      return {
        open: "items",
        thread: open.threadId,
        ...(open.environmentId ? { env: open.environmentId } : {}),
        ...(open.item === null ? {} : { item: open.item }),
      };
    case "repo":
      return { open: `repo:${open.app}` };
    case "steer":
      return { open: open.app ? `steer:${open.app}` : "steer" };
    case "ticket":
      return { open: "ticket" };
  }
}

/**
 * The For-you key of what is open, to mark it in the left column and step from it with J / K: a
 * row's own key, or a Ready-to-test item as `test:<chat>:<item number>`.
 */
export function homeOpenKey(open: HomeOpen | null): string | null {
  if (open?.kind === "row") return open.key;
  if (open?.kind === "items") return testKey(open.threadId, open.item);
  return null;
}

/** A Ready-to-test row's key in the For-you list. */
export const testKey = (threadId: string, item: number | null) => `test:${threadId}:${item ?? ""}`;

/** The next key J (by 1) or K (by -1) moves to; the first one when nothing in the list is open. */
export function stepKey(
  keys: ReadonlyArray<string>,
  current: string | null,
  by: number,
): string | null {
  if (keys.length === 0) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  if (at === -1) return by > 0 ? keys[0]! : keys[keys.length - 1]!;
  return keys[Math.min(keys.length - 1, Math.max(0, at + by))]!;
}

/** Where to go once a row is dealt with: the row after it, else the one before, else nothing. */
export function nextAfter(keys: ReadonlyArray<string>, done: string): string | null {
  const at = keys.indexOf(done);
  if (at === -1) return null;
  return keys[at + 1] ?? keys[at - 1] ?? null;
}

/** A For-you row that a chat is waiting to hear back on: questions and approvals. */
const isAnswerRow = (row: UrgentRow): boolean =>
  row.kind === "asks" ||
  row.kind === "chat" ||
  (row.kind === "need" && row.need.deploy === undefined && row.need.kind === "question");

/**
 * For you's two groups, oldest first in each: Urgent (failed deploys, approvals raised on an item,
 * stuck, issues, hot fixes) and Answers (questions, chats waiting on an approval).
 */
export function forYouGroups(rows: ReadonlyArray<UrgentRow>): {
  readonly urgent: ReadonlyArray<UrgentRow>;
  readonly answers: ReadonlyArray<UrgentRow>;
} {
  const oldest = rows.toSorted((a, b) => a.at.localeCompare(b.at));
  return {
    urgent: oldest.filter((row) => !isAnswerRow(row)),
    answers: oldest.filter(isAnswerRow),
  };
}

/** The hub's Needs you type order and the roles first within a type. */
export interface TypeOrder {
  readonly order: ReadonlyArray<NeedType>;
  readonly firstRoles: ReadonlyArray<string>;
}

/** A row's key, to find it again for J / K and in the address. */
export const rowKey = (row: UrgentRow) =>
  row.kind === "need"
    ? `need:${row.need.id}`
    : row.kind === "asks"
      ? `asks:${row.chat.threadId}`
      : row.kind === "chat"
        ? `chat:${row.key}`
        : `hotfix:${row.ticket.id}`;

/**
 * #95: the home's list in walk order, the one list the computer's left panel, the phone's home
 * and the phone's tab badge all read, so they show the same rows, in the same order, with the
 * same number. Ready to test walks chat by chat, as the list groups it (#14).
 */
export function homeWalk(
  rows: ReadonlyArray<UrgentRow>,
  toTest: ReadonlyArray<ToTestRow>,
  types: TypeOrder | null = null,
) {
  // With the hub's type order, the list reads by type, in the hub's order.
  const typed = types ? typeGroups(rows, types.order, types.firstRoles) : null;
  const groups = { ...forYouGroups(rows), typed };
  const listed = typed
    ? typed.flatMap((group) => group.rows)
    : [...groups.urgent, ...groups.answers];
  const testsInOrder = toTestByChat(toTest).flatMap((group) => group.rows);
  const keys = [
    ...listed.map(rowKey),
    ...testsInOrder.map((row) => testKey(row.threadId, row.item.number)),
  ];
  return { groups, listed, testsInOrder, keys, total: keys.length };
}

/** The agents of a repo with a live chat working or waiting on Rigo. */
const busyAgents = (repo: Pick<HomeRepo, "roster">, nowMs: number) =>
  repo.roster.filter((agent) => {
    const look = agentLook(agent, nowMs);
    return look === "working" || look === "waiting";
  });

/**
 * Repo cards busiest first: red first, then most waiting on Rigo, then most agents working, then
 * by name. Repos with nothing waiting and no agent working fold into the Quiet line.
 */
export function orderRepos<T extends Pick<HomeRepo, "app" | "roster">>(
  repos: ReadonlyArray<T>,
  waiting: (repo: T) => { readonly total: number; readonly red: number },
  nowMs: number,
): { readonly busy: ReadonlyArray<T>; readonly quiet: ReadonlyArray<T> } {
  const scored = repos.map((repo) => ({
    repo,
    ...waiting(repo),
    agents: busyAgents(repo, nowMs).length,
  }));
  const sorted = scored.toSorted(
    (a, b) =>
      b.red - a.red ||
      b.total - a.total ||
      b.agents - a.agents ||
      a.repo.app.localeCompare(b.repo.app),
  );
  return {
    busy: sorted.filter((entry) => entry.total > 0 || entry.agents > 0).map((entry) => entry.repo),
    quiet: sorted
      .filter((entry) => entry.total === 0 && entry.agents === 0)
      .map((entry) => entry.repo),
  };
}

export interface AtWork {
  /** A repo agent's role, or "helper" for a chat working for one (helper, release, auditor, task). */
  readonly role: Agent["role"] | "helper";
  readonly name: string;
  readonly on: string;
  readonly waiting: boolean;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly machine: string | null;
  readonly seenAt: string | null;
  /** when the chat itself last did something (its newest message or run). */
  readonly activeAt: string | null;
}

const ROLE_SHORT: Record<AtWork["role"], string> = {
  frontend: "Front-end",
  developer: "Developer",
  maintenance: "Maintenance",
  helper: "Helper",
};
export const roleShort = (role: AtWork["role"]) => ROLE_SHORT[role];

/** Agents at work, by repo in the Repos column's order: who's on what, nothing to press. */
export function agentsAtWork(
  repos: ReadonlyArray<Pick<HomeRepo, "app" | "roster">>,
  nowMs: number,
  /** With it, the chats working for one (helpers, release helpers, auditor, tasks) running now. */
  itemsHome: ItemsHomeView | null = null,
): ReadonlyArray<{ readonly app: string; readonly agents: ReadonlyArray<AtWork> }> {
  const groups = new Map<string, AtWork[]>();
  for (const repo of repos) {
    const agents = busyAgents(repo, nowMs).flatMap((agent): AtWork[] => {
      const chat = agentChat(agent, nowMs);
      if (!chat) return [];
      const waiting = agentLook(agent, nowMs) === "waiting";
      return [
        {
          role: agent.role,
          name: agent.name,
          on: chat.on ?? (waiting ? (chat.ask ?? chat.waitingFor ?? "a question") : "working"),
          waiting,
          threadId: chat.threadId,
          environmentId: chat.environmentId ?? null,
          machine: chat.machine ?? null,
          seenAt: chat.seenAt ?? null,
          activeAt: chat.activeAt ?? null,
        },
      ];
    });
    if (agents.length > 0) groups.set(repo.app, agents);
  }
  for (const [app, helper] of workingCrew(itemsHome)) {
    if ([...groups.values()].some((list) => list.some((a) => a.threadId === helper.threadId)))
      continue;
    groups.set(app, [...(groups.get(app) ?? []), helper]);
  }
  return [...groups.entries()].map(([app, agents]) => ({ app, agents }));
}

/** Chats the hub reports running now for a chat's work (its crew, state working), by repo. */
function workingCrew(itemsHome: ItemsHomeView | null): ReadonlyArray<readonly [string, AtWork]> {
  const chats = new Map(
    (itemsHome?.repos ?? []).flatMap((repo) => repo.chats.map((chat) => [chat.threadId, chat])),
  );
  const seen = new Set<string>();
  const out: Array<readonly [string, AtWork]> = [];
  for (const chat of chats.values())
    for (const member of chat.crew ?? []) {
      if (member.state !== "working" || seen.has(member.thread)) continue;
      seen.add(member.thread);
      const app = chat.app ?? (chat.parent ? chats.get(chat.parent)?.app : null) ?? "Other chats";
      out.push([
        app,
        {
          role: "helper",
          name: crewKind(member.kind),
          on: crewText(member),
          waiting: false,
          threadId: member.thread,
          environmentId: chat.environmentId,
          machine: null,
          seenAt: null,
          activeAt: null,
        },
      ]);
    }
  return out;
}

/** Two letters for a repo's badge: "Precon" PC, "BizDev Leads" BL, "Data warehouse" DW. */
export function repoInitials(app: string): string {
  const parts = app
    .replace(/\(.*?\)/g, " ")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  const word = parts[0] ?? "?";
  if (/\d/.test(word)) return word.slice(0, 2).toUpperCase();
  const capitals = word.slice(1).match(/[A-Z]/);
  if (capitals) return `${word[0]}${capitals[0]}`.toUpperCase();
  // The first consonant after the first vowel: "Precon" PC, "Materials" MT.
  const consonant = /[aeiouy]+([bcdfghjklmnpqrstvwxz])/i.exec(word.slice(1));
  return `${word[0]}${consonant?.[1] ?? word[1] ?? ""}`.toUpperCase();
}

const norm = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Which repo a sentence names: its full name, or its first word (5+ letters) on its own. */
function repoNamed(sentence: string, apps: ReadonlyArray<string>): string | null {
  const said = ` ${norm(sentence)} `;
  const full = apps
    .filter((app) => norm(app) && said.includes(` ${norm(app)} `))
    .toSorted((a, b) => b.length - a.length)[0];
  if (full) return full;
  const byWord = apps.filter((app) => {
    const first = norm(app).split(" ")[0] ?? "";
    return first.length >= 5 && said.includes(` ${first} `);
  });
  return byWord.length === 1 ? byWord[0]! : null;
}

/** A leading "Precon:" or "BizDev," that only says which repo. */
function withoutRepoLead(sentence: string, app: string): string {
  const names = [app, app.split(/\s+/)[0] ?? app].map((name) =>
    name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const lead = new RegExp(`^(?:${names.join("|")})\\s*[:,\\-–]\\s*`, "i");
  return sentence.replace(lead, "").trim();
}

export interface SteerSegment {
  /** null: no repo named and none picked; the panel asks which. */
  readonly app: string | null;
  readonly text: string;
}

/**
 * The one Steer box (#11): splits what was said by the repo each sentence names. A sentence that
 * names none stays with the repo before it (or the picked one). One segment per repo, in the order
 * they were first named.
 */
export function splitSteer(
  text: string,
  apps: ReadonlyArray<string>,
  picked: string | null,
): ReadonlyArray<SteerSegment> {
  if (picked) return text.trim() ? [{ app: picked, text: text.trim() }] : [];
  const byApp = new Map<string | null, string[]>();
  let current: string | null = null;
  for (const sentence of sentences(text)) {
    const named = repoNamed(sentence, apps);
    if (named) current = named;
    const said = named ? withoutRepoLead(sentence, named) : sentence;
    if (!said) continue;
    const list = byApp.get(current) ?? [];
    list.push(said);
    byApp.set(current, list);
  }
  return [...byApp].map(([app, list]) => ({ app, text: list.map((line) => `${line}.`).join(" ") }));
}
