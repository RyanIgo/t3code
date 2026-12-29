/**
 * Fleet fork: an agent's status, one rule and one wording for every card, list and header.
 * Rigo's move first (his asks on the one list), then whether the agent has a live chat, then what
 * that chat reports. Items with the agent don't make it Working; only its own chat running does.
 */

import { asksIn, groupPart, type ListRepo, type OneList, repoPart } from "./needs/oneList.logic";

export const ONE_AGENT_STATUS_FLAG = "b9483f93ebed-ok";

export type AgentStatus = "you" | "working" | "idle" | "stopped";

export const AGENT_STATUS_WORD: Record<AgentStatus, string> = {
  you: "Waiting on you",
  working: "Working",
  idle: "Idle",
  stopped: "Stopped",
};

export const AGENT_STATUS_DOT: Record<AgentStatus, string> = {
  you: "bg-warning",
  working: "bg-info",
  idle: "bg-muted-foreground/50",
  stopped: "bg-border",
};

export interface StatusChat {
  readonly state: string;
  readonly running?: boolean | undefined;
}

/**
 * `asks`: the agent's fix, approve and answer entries on the one list; null where that list isn't
 * read, and then the chat saying it waits counts instead.
 */
export function agentStatus(chat: StatusChat | null, asks: number | null): AgentStatus {
  const onYou = asks === null ? chat?.state === "waiting" || chat?.state === "you" : asks > 0;
  if (onYou) return "you";
  if (!chat) return "stopped";
  return chat.state === "working" || chat.running === true ? "working" : "idle";
}

/** The status with what the chat says it's on: "Working · On: alternates export". */
export const agentStatusLine = (status: AgentStatus, on: string | null | undefined): string =>
  on && status !== "stopped"
    ? `${AGENT_STATUS_WORD[status]} · On: ${on}`
    : AGENT_STATUS_WORD[status];

/** A repo agent's asks in its repo's part of the one list (its card key is `agent:<role>`). */
export const agentAsksIn = (repo: ListRepo, role: string): number => {
  const part = groupPart(repo, `agent:${role}`);
  return part ? asksIn(part) : 0;
};

export const agentAsks = (list: OneList, app: string, role: string): number =>
  agentAsksIn(repoPart(list, app), role);
