/**
 * Where a chat opened from Home lives, for its full Work Items screen (#61): the machine the hub
 * reported, else one this window knows the chat on. With neither, the screen opens hub-only on
 * this window's own machine (voice input), and `live` is false: nothing goes to the chat.
 */
export function itemsChatPlace(
  chat: { readonly threadId: string; readonly environmentId: string | null },
  knownThreads: ReadonlyArray<{ readonly id: string; readonly environmentId: string }>,
  localEnvironmentId: string | null,
): { readonly environmentId: string; readonly live: boolean } | null {
  if (chat.environmentId) return { environmentId: chat.environmentId, live: true };
  const known = knownThreads.find((thread) => thread.id === chat.threadId);
  if (known) return { environmentId: known.environmentId, live: true };
  return localEnvironmentId ? { environmentId: localEnvironmentId, live: false } : null;
}
