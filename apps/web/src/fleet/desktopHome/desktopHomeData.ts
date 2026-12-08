import type { UrgentRow } from "../phoneNow/phoneNowData";
import { type Agent, agentChat, agentLook, type HomeRepo } from "../phoneRepos/phoneReposData";
import { sentences } from "../phoneRepos/steer";

/**
 * Fleet fork (#11): the desktop home's rules, kept pure so they can be tested on real shapes.
 * For you (what only Rigo can unblock), Repos busiest first, Agents at work, and the one Steer box
 * that can steer several repos at once.
 */

/** Layout 1: For you | Repos | Agents at work. Layout 2: one reading column. */
export type HomeLayout = "columns" | "single";

const LAYOUT_KEY = "fleet.desktopHome.layout";

/** This browser's layout (a per-viewer preference); columns when unset or unreadable. */
export function readHomeLayout(): HomeLayout {
  try {
    return globalThis.localStorage?.getItem(LAYOUT_KEY) === "single" ? "single" : "columns";
  } catch {
    return "columns";
  }
}

export function saveHomeLayout(layout: HomeLayout): void {
  try {
    globalThis.localStorage?.setItem(LAYOUT_KEY, layout);
  } catch {
    // Private window or blocked storage: the switch still works for this visit.
  }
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
  readonly role: Agent["role"];
  readonly name: string;
  readonly on: string;
  readonly waiting: boolean;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly machine: string | null;
  readonly seenAt: string | null;
}

const ROLE_SHORT: Record<Agent["role"], string> = {
  frontend: "Front-end",
  developer: "Developer",
  maintenance: "Maintenance",
};
export const roleShort = (role: Agent["role"]) => ROLE_SHORT[role];

/** Agents at work, by repo in the Repos column's order: who's on what, nothing to press. */
export function agentsAtWork(
  repos: ReadonlyArray<Pick<HomeRepo, "app" | "roster">>,
  nowMs: number,
): ReadonlyArray<{ readonly app: string; readonly agents: ReadonlyArray<AtWork> }> {
  return repos.flatMap((repo) => {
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
        },
      ];
    });
    return agents.length > 0 ? [{ app: repo.app, agents }] : [];
  });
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
