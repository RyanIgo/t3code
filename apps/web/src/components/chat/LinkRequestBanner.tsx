import { linkRequestTargetName, waitingLinkRequest } from "@t3tools/client-runtime/link-request";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { LinkIcon } from "lucide-react";

import { useReleaseFlag } from "../../fleet/releaseFlags";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { LinkRequestActions } from "./LinkRequestCard";

/**
 * Names a link request the thread still waits on above the composer, with the card's own
 * answers, so it can be answered after later turns have pushed the card out of view.
 */
export function useWaitingLinkRequestBannerItem(
  environmentId: EnvironmentId | null | undefined,
  turnItems: ReadonlyArray<{ readonly type: string; readonly ordinal: number }>,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const messages = useMessages();
  const enabled = useReleaseFlag("d7df04916a62-ok");
  const item = enabled ? waitingLinkRequest(turnItems) : null;
  if (item === null || environmentId == null) return null;
  // The agent's hint names a machine it gave only by id, such as "admins-Mac-mini".
  const target =
    item.url !== undefined ? linkRequestTargetName(item, messages) : item.hint?.trim() || null;
  return {
    id: `link-request:${item.id}`,
    variant: "info",
    icon: <LinkIcon />,
    title:
      target === null
        ? gt("An agent is waiting for you to link a machine")
        : gt("An agent is waiting for you to link {target}", { target }),
    ...(item.reason.trim() ? { description: item.reason } : {}),
    actions: (
      <LinkRequestActions
        environmentId={environmentId}
        item={item}
        className="flex items-center gap-1"
        onDeclineError={(message) => {
          if (message === null) return;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt("Could not decline"),
              description: message,
            }),
          );
        }}
      />
    ),
  };
}
