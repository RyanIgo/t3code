import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { DateTime } from "effect";

import { useThreadProjection, useVisibleThreadShells } from "~/state/entities";

import { needsOfChat, useNeeds } from "../needs/needsData";
import type { RepoTicket } from "../phoneRepos/phoneReposData";
import { useThreadMessageSender } from "../review/useThreadMessageSender";
import { useScreenNow } from "../useScreenNow";
import { useWorkItems } from "../workItems/workItemsStore";
import { imageUrl } from "../workItems/workItems";
import { type ChatWords, conversation } from "./ticketScreen.logic";
import { waitingAsks } from "./waiting.logic";

/** A ticket's chat among the chats this T3 knows; null when no machine here has it. */
export function useTicketThread(ticket: Pick<RepoTicket, "agent"> | null): ScopedThreadRef | null {
  const threads = useVisibleThreadShells();
  const found = ticket?.agent ? threads.find((thread) => thread.id === ticket.agent) : undefined;
  return found ? scopeThreadRef(found.environmentId, found.id) : null;
}

/** A chat's items and everything it waits on Rigo for, the ticket's own word included. */
export function useTicketWaiting(threadId: string, ticket: RepoTicket | null) {
  const now = useScreenNow();
  const { items, meta, loaded } = useWorkItems(threadId);
  const needs = needsOfChat(useNeeds(), threadId).needs;
  const open = ticket?.state !== "closed";
  const asks = open ? waitingAsks({ items, asks: meta.asks, needs, ticket, now }) : [];
  return { asks, items, general: meta.asks, loaded, now };
}

/** The ticket chat's conversation, and how to write to its agent (undefined: out of reach). */
export function useTicketTalk(
  threadId: string,
  threadRef: ScopedThreadRef | null,
  items: Parameters<typeof conversation>[1],
) {
  const thread = useThreadProjection(threadRef);
  // Ids can't be blank, so a chat no machine here has gets a machine name that matches none.
  const send = useThreadMessageSender(
    threadRef ?? scopeThreadRef("not-connected" as EnvironmentId, threadId as ThreadId),
  );
  const words: ReadonlyArray<ChatWords> | null = thread
    ? thread.projection.messages
        .filter((message) => !message.streaming && message.notification === undefined)
        .map((message) => ({
          id: message.id,
          role: message.role,
          text: message.text,
          at: DateTime.formatIso(message.createdAt),
          runId: message.runId,
          own: message.createdBy === "user" && message.senderThreadId === undefined,
        }))
    : null;
  return {
    entries: conversation(words, items),
    // A chat message carries text only, so pictures go along as links to the hub's copy.
    send:
      threadRef && send
        ? (text: string, images: ReadonlyArray<string>) =>
            send(
              [
                text,
                ...images.map((id) => `Picture: ${new URL(imageUrl(id), window.location.origin)}`),
              ]
                .filter(Boolean)
                .join("\n"),
            )
        : undefined,
  };
}
