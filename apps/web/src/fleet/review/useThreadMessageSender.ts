import type { ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

import { useAppMessageSender } from "../../components/review/reviewWindow";
import { newMessageId } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";

/**
 * Fleet fork: sends a message to a chat's agent as the user. The open chat lends its own sender;
 * where the chat isn't open (the hub home's Work Items), the turn is started directly, so Start
 * and Stop work there too. Undefined until the chat's machine has reported the chat.
 */
export function useThreadMessageSender(
  threadRef: ScopedThreadRef,
): ((text: string) => Promise<void>) | undefined {
  const lent = useAppMessageSender(scopedThreadKey(threadRef));
  const thread = useQuietThreadShell(threadRef);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  if (lent) return lent;
  if (thread === null) return undefined;
  return async (text) => {
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        dispatchMode: "queue",
      },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      throw error instanceof Error ? error : new Error("Couldn't send to the chat's agent.");
    }
  };
}
