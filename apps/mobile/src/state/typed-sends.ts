import type { MessageId } from "@t3tools/contracts";

// Sends from the chat's own composer that haven't had to wait. Kept in memory only: a message
// that outlives the app, a retry or a connection was queued, and no longer says "just typed".
const typedSends = new Set<MessageId>();

export const markTypedSend = (messageId: MessageId): void => void typedSends.add(messageId);

/** Whether this send is still the press itself; asking uses it up, so a retry isn't. */
export const takeTypedSend = (messageId: MessageId): boolean => typedSends.delete(messageId);

/** These messages had to wait. */
export function forgetTypedSends(messages: ReadonlyArray<{ readonly messageId: MessageId }>): void {
  for (const { messageId } of messages) typedSends.delete(messageId);
}
