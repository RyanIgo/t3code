import { type Agent, type ChatRoleType, agentChat } from "../phoneRepos/phoneReposData";

/**
 * Fleet fork (#60): the repo drop-down on a repo page and under a repo chat's top bar — every
 * repo from the hub's home, and where picking one goes.
 */
export interface SwitchRepo {
  readonly app: string;
  readonly roster: ReadonlyArray<Agent>;
}

/** The repos to pick from, by name; the current one is kept even before the home lists it. */
export function repoChoices(
  repos: ReadonlyArray<{ readonly app: string }>,
  current: string,
): ReadonlyArray<string> {
  const apps = new Set(repos.map((repo) => repo.app));
  apps.add(current);
  return [...apps].toSorted((a, b) => a.localeCompare(b));
}

export type SwitchTarget =
  | {
      readonly kind: "chat";
      readonly threadId: string;
      readonly environmentId: string | null;
    }
  | { readonly kind: "repo"; readonly app: string };

/**
 * From a chat that is `role` on its repo, picking `app`: that repo's chat for the same agent when
 * it has a live one this browser can open (the agent cards' own pick), otherwise its page. With
 * `oneAddress`, always its page, as on the repo page.
 */
export function switchTarget(input: {
  readonly oneAddress?: boolean;
  readonly repos: ReadonlyArray<SwitchRepo>;
  readonly app: string;
  readonly role: ChatRoleType | null;
  readonly nowMs: number;
  readonly reachable: (threadId: string) => boolean;
}): SwitchTarget {
  if (input.oneAddress) return { kind: "repo", app: input.app };
  const agent = input.repos
    .find((repo) => repo.app === input.app)
    ?.roster.find((entry) => entry.role === input.role);
  const chat = agent ? agentChat(agent, input.nowMs) : null;
  return chat && input.reachable(chat.threadId)
    ? { kind: "chat", threadId: chat.threadId, environmentId: chat.environmentId ?? null }
    : { kind: "repo", app: input.app };
}
