import { scopedThreadKey } from "@t3tools/client-runtime/environment";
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
  /** The chat whose Work Items say it. */
  readonly chat: string;
  /** The card on screen in Work Items (null: none), and its screen. */
  readonly card: string | null;
  readonly url: string | null;
  /** He pressed its "Open the screen"; otherwise the card on screen only changed. */
  readonly open: boolean;
}

/** Work Items' word on the card on screen, or null for any other message. */
export function cardScreenFrom(data: unknown): CardScreenMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, chat, card, url, open } = data as Record<string, unknown>;
  if (type !== "t3-fleet:card-screen" || typeof chat !== "string") return null;
  const link = pageLinkFrom({ type: "t3-fleet:open-link", url });
  return {
    chat,
    card: typeof card === "string" ? card : null,
    url: link?.url ?? null,
    open: open === true,
  };
}

interface CardTab {
  readonly id: string;
  readonly card: string | null;
}

/** A chat's card tab, kept for this window so a reload or another chat doesn't lose it. */
export function cardTabMemory(chat: string, storage: Pick<Storage, "getItem" | "setItem">) {
  const key = `t3-fleet:card-tab:${chat}`;
  return {
    load: (): CardTab | null => {
      try {
        const saved = JSON.parse(storage.getItem(key) ?? "null") as Partial<CardTab> | null;
        if (typeof saved?.id !== "string") return null;
        return { id: saved.id, card: typeof saved.card === "string" ? saved.card : null };
      } catch {
        return null;
      }
    },
    save: (tab: CardTab | null): void => {
      try {
        storage.setItem(key, JSON.stringify(tab));
      } catch {
        // Full or blocked storage: the tab is only followed until the next reload.
      }
    },
  };
}

/** How long a reloaded window may take to get its browser tabs back from the chat's machine. */
const TABS_BACK_MS = 15_000;
const TABS_LOOK_MS = 100;

/**
 * The one browser tab that shows a test card's screen: opened by the card's button, then moved
 * with the card on screen, or closed when that card has no screen. Never another tab of the chat.
 */
export function createCardTab(browser: {
  /** Opens `url` in a new tab: its id, or null when it opened elsewhere. */
  readonly open: (url: string) => Promise<string | null>;
  readonly close: (tabId: string) => Promise<void>;
  readonly has: (tabId: string) => boolean;
  readonly memory: ReturnType<typeof cardTabMemory>;
  readonly tabsBackMs?: number;
}): (message: Omit<CardScreenMessage, "chat">) => Promise<void> {
  let tab = browser.memory.load();
  const keep = (next: CardTab | null) => {
    tab = next;
    browser.memory.save(next);
  };
  // After a reload the tab it remembers may come back a little later.
  const until = Date.now() + (browser.tabsBackMs ?? TABS_BACK_MS);
  const isBack = async (id: string) => {
    while (!browser.has(id)) {
      if (Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, TABS_LOOK_MS));
    }
    return true;
  };
  const follow = async ({ card, url, open }: Omit<CardScreenMessage, "chat">) => {
    const last = tab;
    if (!open && (last === null || last.card === card || !(await isBack(last.id)))) return;
    const id = url === null ? null : await browser.open(url);
    keep(id === null ? null : { id, card });
    if (last === null || last.id === id) return;
    if (browser.has(last.id)) await browser.close(last.id);
    // His own press doesn't wait for the old tab; it closes when it comes back.
    else void isBack(last.id).then((back) => (back ? browser.close(last.id) : undefined));
  };
  // One at a time: a card that changes while a tab opens must find that tab.
  let queue = Promise.resolve();
  return (message) => (queue = queue.then(() => follow(message)).catch(() => undefined));
}

/** Fleet fork: a link clicked or "Open"ed on the Page opens a PR in T3's PR panel, anything else in this chat's embedded browser. */
export function usePageLinks(
  enabled: boolean,
  threadRef: ScopedThreadRef,
): (url: string) => Promise<void> {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const closePreview = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  const openChangeRequest = useOpenChangeRequestLink(threadRef);
  // A card's tab belongs to the chat it was asked in, also when he moves to another meanwhile.
  const open = useEffectEvent(async (url: string, chat = threadRef): Promise<string | null> => {
    // A pull request link opens T3's own pull request panel, as it does from the chat.
    const asClick = { preventDefault() {}, stopPropagation() {}, metaKey: false, ctrlKey: false };
    if (openChangeRequest(asClick, url)) return null;
    // A PR T3 can't place in a project here: the embedded browser isn't signed in to GitHub and
    // shows a 404 for a private repo, so use a normal tab, where he is.
    if (sourceControlClients.parseChangeRequestUrl(url)) {
      window.open(url, "_blank", "noopener");
      return null;
    }
    const result = await openUrlInPreview({ threadRef: chat, url, openPreview }).catch(() => null);
    if (result?._tag === "Success") {
      recordVisitForThread(chat, url);
      return readThreadPreviewState(rightPanelHostRef(chat)).activeTabId;
    }
    // No browser for this chat (or it failed): a normal tab still gets him there.
    window.open(url, "_blank", "noopener");
    return null;
  });
  const close = useEffectEvent(async (tabId: string, chat: ScopedThreadRef) => {
    const host = rightPanelHostRef(chat);
    const snapshot = readThreadPreviewState(host).sessions[tabId] ?? null;
    const result = await closePreviewSession({ closePreview, snapshot, tabId, threadRef: host });
    if (result._tag === "Success")
      useRightPanelStore.getState().closeSurface(host, `browser:${tabId}`);
  });
  const cardTabOf = useEffectEvent(
    (tabs: Map<string, ReturnType<typeof createCardTab>>, from: string) => {
      const chat = threadRef;
      // Said just before he moved to another chat: not about this one's tab.
      if (from !== chat.threadId) return null;
      const key = scopedThreadKey(chat);
      const known = tabs.get(key);
      if (known) return known;
      const made = createCardTab({
        open: (url) => open(url, chat),
        close: (tabId) => close(tabId, chat),
        has: (tabId) => readThreadPreviewState(rightPanelHostRef(chat)).sessions[tabId] != null,
        memory: cardTabMemory(key, window.sessionStorage),
      });
      tabs.set(key, made);
      return made;
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the Page editor (an iframe) asking to open a link
  useEffect(() => {
    if (!enabled) return;
    const cardTabs = new Map<string, ReturnType<typeof createCardTab>>();
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const shown = cardScreenFrom(event.data);
      if (shown) return void cardTabOf(cardTabs, shown.chat)?.(shown);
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
