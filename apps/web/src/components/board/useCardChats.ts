import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { isOrchestratorTitle } from "../command/fleetOrchestrator";
import type { CardChatState } from "./boardCards.logic";
import { cardChatOf } from "./cardChat.logic";
import { useFleetBoardThreads } from "./useFleetBoardThreads";

/** Every chat the board can place, with the project (sidebar group) it belongs to. */
export function useCardChats(includeSettled: boolean): CardChatState[] {
  const groups = useSidebarProjectGroups();
  const { threads } = useFleetBoardThreads(includeSettled);
  const projectKeyByRef = new Map<string, string>();
  for (const group of groups) {
    for (const ref of group.memberProjectRefs) {
      projectKeyByRef.set(`${ref.environmentId}:${ref.projectId}`, group.projectKey);
    }
  }
  return threads
    .filter((thread) => !isOrchestratorTitle(thread.title))
    .map((thread) =>
      cardChatOf(
        thread,
        projectKeyByRef.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
      ),
    );
}
