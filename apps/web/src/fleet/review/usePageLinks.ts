import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { openUrlInPreview } from "../../browser/openFileInPreview";
import { recordVisitForThread } from "../../browserHistoryStore";
import { openSplitWindow } from "../../components/chat/externalLinkContextMenu";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";

import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";

/** Only web links leave the Page frame for the browser beside it. */
export function pageLinkFrom(data: unknown): { url: string; split: boolean } | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, url, split } = data as { type?: unknown; url?: unknown; split?: unknown };
  if (type !== "t3-fleet:open-link" || typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? { url: parsed.href, split: split === true }
      : null;
  } catch {
    return null;
  }
}

/** Fleet fork: a link clicked or "Open"ed on the Page opens a PR in T3's PR panel, anything else in this chat's embedded browser. */
export function usePageLinks(
  enabled: boolean,
  threadRef: ScopedThreadRef,
): (url: string) => Promise<void> {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openChangeRequest = useOpenChangeRequestLink(threadRef);
  const open = useEffectEvent(async (url: string) => {
    // A pull request link opens T3's own pull request panel, as it does from the chat.
    const asClick = { preventDefault() {}, stopPropagation() {}, metaKey: false, ctrlKey: false };
    if (openChangeRequest(asClick, url)) return;
    // A PR T3 can't place in a project here: the embedded browser isn't signed in to GitHub and
    // shows a 404 for a private repo, so use a normal tab, where he is.
    if (sourceControlClients.parseChangeRequestUrl(url)) {
      window.open(url, "_blank", "noopener");
      return;
    }
    const result = await openUrlInPreview({ threadRef, url, openPreview }).catch(() => null);
    if (result?._tag === "Success") recordVisitForThread(threadRef, url);
    // No browser for this chat (or it failed): a normal tab still gets him there.
    else window.open(url, "_blank", "noopener");
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the Page editor (an iframe) asking to open a link
  useEffect(() => {
    if (!enabled) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const link = pageLinkFrom(event.data);
      // Shift+Open on the Page: split screen beside this window, for a site the embedded browser can't show.
      if (link?.split) openSplitWindow(link.url);
      else if (link) void open(link.url);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [enabled]);
  return open;
}
