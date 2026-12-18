import type { OneList } from "../needs/oneList.logic";
import { agentLook, type HomeRepo } from "./phoneReposData";

export interface RepoListRow {
  readonly app: string;
  /** Questions, approvals and fixes waiting on Rigo. */
  readonly answers: number;
  readonly tests: number;
  /** Agents working right now. */
  readonly running: number;
}

/**
 * The phone's Repos page, one row per repo in the order every list of repos shows (Rigo's
 * saved order when there is one), with what it waits on from the one list and who is running.
 */
export function repoListRows(
  repos: ReadonlyArray<Pick<HomeRepo, "app" | "roster">>,
  list: Pick<OneList, "repos">,
  nowMs: number,
): RepoListRow[] {
  const words = new Map(list.repos.map((repo) => [repo.app, repo.words]));
  return repos.map((repo) => {
    const counts = words.get(repo.app);
    return {
      app: repo.app,
      answers: counts ? counts.answer + counts.approve + counts.fix : 0,
      tests: counts?.test ?? 0,
      running: repo.roster.filter((agent) => agentLook(agent, nowMs) === "working").length,
    };
  });
}

/** "2 answers · 1 to test · 1 running", or null when the repo waits on nothing. */
export function repoListLine(row: RepoListRow): string | null {
  const parts = [
    row.answers > 0 ? `${row.answers} ${row.answers === 1 ? "answer" : "answers"}` : null,
    row.tests > 0 ? `${row.tests} to test` : null,
    row.running > 0 ? `${row.running} running` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}
