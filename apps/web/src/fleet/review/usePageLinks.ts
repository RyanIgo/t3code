import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { openUrlInPreview } from "../../browser/openFileInPreview";
import { recordVisitForThread } from "../../browserHistoryStore";
import { openSplitWindow } from "../../components/chat/externalLinkContextMenu";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";

import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { closePreviewSession } from "../../components/preview/closePreviewSession";
import { readThreadPreviewState } from "../../previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "../../rightPanelStore";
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

interface CardScreenMessage {
  /** The card on screen in Work Items (null: none), and its screen. */
  readonly card: string | null;
  readonly url: string | null;
  /** He pressed its "Open the screen"; otherwise the card on screen only changed. */
  readonly open: boolean;
}

/** Work Items' word on the card on screen, or null for any other message. */
export function cardScreenFrom(data: unknown): CardScreenMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, card, url, open } = data as Record<string, unknown>;
  if (type !== "t3-fleet:card-screen") return null;
  const link = pageLinkFrom({ type: "t3-fleet:open-link", url });
  return {
    card: typeof card === "string" ? card : null,
    url: link?.url ?? null,
    open: open === true,
  };
}

/**
 * The one browser tab that shows a test card's screen: opened by the card's button, then moved
 * with the card on screen, or closed when that card has no screen. Never another tab of the chat.
 */
export function createCardTab(browser: {
  /** Opens `url` in a new tab: its id, or null when it opened elsewhere. */
  readonly open: (url: string) => Promise<string | null>;
  readonly close: (tabId: string) => Promise<void>;
  readonly has: (tabId: string) => boolean;
}): (message: CardScreenMessage) => Promise<void> {
  let tab: { readonly id: string; readonly card: string | null } | null = null;
  const follow = async ({ card, url, open }: CardScreenMessage) => {
    const shown = tab !== null && browser.has(tab.id) ? tab : null;
    if (!open && (shown === null || shown.card === card)) return;
    tab = null;
    const id = url === null ? null : await browser.open(url);
    if (id !== null) tab = { id, card };
    if (shown !== null && shown.id !== id) await browser.close(shown.id);
  };
  // One at a time: a card that changes while a tab opens must find that tab.
  let last = Promise.resolve();
  return (message) => (last = last.then(() => follow(message)).catch(() => undefined));
}

/** Fleet fork: a link clicked or "Open"ed on the Page opens a PR in T3's PR panel, anything else in this chat's embedded browser. */
export function usePageLinks(
  enabled: boolean,
  threadRef: ScopedThreadRef,
): (url: string) => Promise<void> {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const closePreview = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  const openChangeRequest = useOpenChangeRequestLink(threadRef);
  const open = useEffectEvent(async (url: string): Promise<string | null> => {
    // A pull request link opens T3's own pull request panel, as it does from the chat.
    const asClick = { preventDefault() {}, stopPropagation() {}, metaKey: false, ctrlKey: false };
    if (openChangeRequest(asClick, url)) return null;
    // A PR T3 can't place in a project here: the embedded browser isn't signed in to GitHub and
    // shows a 404 for a private repo, so use a normal tab, where he is.
    if (sourceControlClients.parseChangeRequestUrl(url)) {
      window.open(url, "_blank", "noopener");
      return null;
    }
    const result = await openUrlInPreview({ threadRef, url, openPreview }).catch(() => null);
    if (result?._tag === "Success") {
      recordVisitForThread(threadRef, url);
      return readThreadPreviewState(rightPanelHostRef(threadRef)).activeTabId;
    }
    // No browser for this chat (or it failed): a normal tab still gets him there.
    window.open(url, "_blank", "noopener");
    return null;
  });
  const close = useEffectEvent(async (tabId: string) => {
    const host = rightPanelHostRef(threadRef);
    const snapshot = readThreadPreviewState(host).sessions[tabId] ?? null;
    const result = await closePreviewSession({ closePreview, snapshot, tabId, threadRef: host });
    if (result._tag === "Success")
      useRightPanelStore.getState().closeSurface(host, `browser:${tabId}`);
  });
  const has = useEffectEvent(
    (tabId: string) => readThreadPreviewState(rightPanelHostRef(threadRef)).sessions[tabId] != null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the Page editor (an iframe) asking to open a link
  useEffect(() => {
    if (!enabled) return;
    const cardTab = createCardTab({
      open: (url) => open(url),
      close: (tabId) => close(tabId),
      has: (tabId) => has(tabId),
    });
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const shown = cardScreenFrom(event.data);
      if (shown) return void cardTab(shown);
      const link = pageLinkFrom(event.data);
      // Shift+Open on the Page: split screen beside this window, for a site the embedded browser can't show.
      if (link?.split) openSplitWindow(link.url);
      else if (link) void open(link.url);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [enabled]);
  return async (url) => void (await open(url));
}
