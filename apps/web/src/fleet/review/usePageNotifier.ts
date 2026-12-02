import { type ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { Option, Schema } from "effect";
import { useEffect, useEffectEvent } from "react";

import { useAppMessageSender } from "../../components/review/reviewWindow";

const NOTIFY_KEY = "t3-fleet:page-notify";
const QUIET_MS = 15_000;
const TELL =
  "Rigo updated this chat's Page or commented on it. Read it with `node ~/.claude/skills/dev-desk/desk.mjs chatpage show`, then act on its Working on, Priority and To test lines and answer open comments (`chatpage reply`, `chatpage resolve`).";

const PageState = Schema.Struct({ humanVersion: Schema.Number, agentSeen: Schema.Number });
const decodePage = Schema.decodeUnknownOption(PageState);

// Per chat: the version of Rigo's edits the agent was last told about, so a chat that is busy
// is told once, not after every pause in his typing.
const told = new Map<string, number>();

function notifyEnabled(): boolean {
  try {
    return window.localStorage.getItem(NOTIFY_KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * Fleet fork: when Rigo edits the chat's Page and stops for a moment, queue one message to the
 * chat's agent telling it to read the Page. The editor (an iframe on the hub) reports each save;
 * the hub knows whether the agent has already read that version.
 */
export function usePageNotifier(threadRef: ScopedThreadRef, enabled: boolean) {
  const key = scopedThreadKey(threadRef);
  const send = useAppMessageSender(key);
  const { threadId } = threadRef;

  const notify = useEffectEvent(async () => {
    if (!notifyEnabled() || send === undefined) return;
    try {
      const response = await fetch(`/fleet/workpages/${encodeURIComponent(threadId)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) return;
      const page = Option.getOrNull(decodePage(await response.json()));
      if (page === null || page.humanVersion <= page.agentSeen) return;
      if ((told.get(key) ?? 0) > page.agentSeen) return;
      await send(TELL);
      told.set(key, page.humanVersion);
    } catch {
      // The hub or the chat can't be reached; the next edit tries again.
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the Page editor's save reports (an iframe) and runs a quiet-period timer
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (
        typeof data !== "object" ||
        data === null ||
        !("type" in data) ||
        data.type !== "t3-fleet:page-edited" ||
        !("threadId" in data) ||
        data.threadId !== threadId
      )
        return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void notify(), QUIET_MS);
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
  }, [enabled, threadId]);
}
