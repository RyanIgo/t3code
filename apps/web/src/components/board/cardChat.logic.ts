/** Fleet fork: a thread as the Board holds it (column, what it asks, its PRs), for the Board and the hub. */
import type { CardChatState, CardPullRequestState } from "./boardCards.logic";
import { resolveFleetBoardCard } from "./fleetBoard.logic";
import type { BoardThread } from "./useFleetBoardThreads";

function pullRequestState(
  snapshot: { state: string; isDraft: boolean; mergedAt?: string | null | undefined } | null,
): CardPullRequestState {
  if (snapshot === null) return "unknown";
  if (snapshot.mergedAt || snapshot.state === "merged") return "merged";
  if (snapshot.state === "open") return snapshot.isDraft ? "draft" : "open";
  return "closed";
}

export function cardChatOf(thread: BoardThread, projectKey: string | null): CardChatState {
  const resolved = resolveFleetBoardCard(thread);
  return {
    environmentId: thread.environmentId,
    threadId: thread.id,
    title: thread.title,
    projectKey,
    column: resolved.column,
    needsYou: resolved.column === "needs",
    asking:
      resolved.column !== "needs"
        ? null
        : thread.hasPendingApprovals
          ? "approval"
          : thread.pendingSubagentRequest === "approval"
            ? "subagent approval"
            : thread.hasPendingUserInput
              ? "question"
              : resolved.nextStep === "Usage limit reached"
                ? "limit"
                : resolved.nextStep.startsWith("Failed")
                  ? "failed"
                  : resolved.nextStep === "Plan ready to review"
                    ? "plan"
                    : "guest",
    working: resolved.tone === "working",
    hasPullRequest: Boolean(thread.linkedPullRequest),
    pullRequestNumber: thread.linkedPullRequest?.number ?? null,
    pullRequests: (thread.pullRequests ?? [])
      .filter((link) => link.source !== "stack-dismissed")
      .map((link) => ({
        url: link.url,
        label: `${link.repository.split("/").pop() ?? link.repository}#${link.number}`,
        state: pullRequestState(link.snapshot),
        checks: link.snapshot?.checksState ?? null,
        mergeability: link.snapshot?.mergeability ?? null,
      })),
    since: resolved.since ?? thread.updatedAt,
    worktree: thread.worktreePath ?? null,
    branch: thread.branch ?? null,
  };
}
