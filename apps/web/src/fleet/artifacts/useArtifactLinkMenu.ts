import type { ScopedThreadRef } from "@t3tools/contracts";

import { openUrlInPreview } from "~/browser/openFileInPreview";
import { isPreviewAvailableFor } from "~/browser/previewRuntime";
import { useOpenInSystemBrowser } from "~/browser/useOpenInSystemBrowser";
import { recordVisitForThread } from "~/browserHistoryStore";
import { showExternalLinkContextMenu } from "~/components/chat/externalLinkContextMenu";
import { toastManager } from "~/components/ui/toast";
import { readLocalApi } from "~/localApi";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

/**
 * The chat's own link menu (Open in integrated browser, Open in new tab, Split screen, Copy
 * Link) for an artifact or a link inside one, at a screen position. Relative links are the hub's.
 */
export function useArtifactLinkMenu(
  threadRef: ScopedThreadRef,
): (href: string, position: { readonly x: number; readonly y: number }) => void {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInSystemBrowser = useOpenInSystemBrowser(threadRef.environmentId);
  return (href, position) => {
    const url = new URL(href, window.location.origin).href;
    const api = readLocalApi();
    if (!api) {
      window.open(url, "_blank", "noopener");
      return;
    }
    void showExternalLinkContextMenu({
      href: url,
      position,
      canOpenInPreview: isPreviewAvailableFor(threadRef.environmentId),
      showContextMenu: (items, at) => api.contextMenu.show(items, at),
      openInPreview: async (target) => {
        const result = await openUrlInPreview({ threadRef, url: target, openPreview });
        if (result._tag === "Success") recordVisitForThread(threadRef, target);
        else window.open(target, "_blank", "noopener");
      },
      openExternal: (target) =>
        openInSystemBrowser(target).catch(() => {
          window.open(target, "_blank", "noopener");
        }),
      copyLink: (target) => navigator.clipboard.writeText(target),
      reportFailure: () => toastManager.add({ type: "error", title: "Couldn't open that link" }),
    });
  };
}
