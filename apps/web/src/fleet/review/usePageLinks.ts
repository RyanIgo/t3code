import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { openUrlInPreview } from "../../browser/openFileInPreview";
import { recordVisitForThread } from "../../browserHistoryStore";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";

/** Only web links leave the Page frame for the browser beside it. */
export function pageLinkFrom(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, url } = data as { type?: unknown; url?: unknown };
  if (type !== "t3-fleet:open-link" || typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Fleet fork: a link clicked or "Open"ed on the Page opens in this chat's embedded browser. */
export function usePageLinks(enabled: boolean, threadRef: ScopedThreadRef): void {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const open = useEffectEvent(async (url: string) => {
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
      const url = pageLinkFrom(event.data);
      if (url !== null) void open(url);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [enabled]);
}
