/** How long a chat's machine gets to connect before its Work Items open hub-only (#61). */
export const CONNECT_GRACE_MS = 4_000;

/** The environment id a hub-only screen uses when this window has no machine of its own. */
export const HUB_ONLY_ENVIRONMENT = "hub-only";

/**
 * Where a chat's Work Items open from Home (#61): its reported or known machine, live while
 * connected. No machine: hub-only at once. A machine not connected: null (connecting) until
 * `waitedForConnect`, then hub-only, and live again once it connects.
 */
export function itemsChatPlace(
  chat: { readonly threadId: string; readonly environmentId: string | null },
  knownThreads: ReadonlyArray<{ readonly id: string; readonly environmentId: string }>,
  localEnvironmentId: string | null,
  connectedEnvironmentIds: ReadonlyArray<string>,
  waitedForConnect: boolean,
): { readonly environmentId: string; readonly live: boolean } | null {
  const machine =
    chat.environmentId ??
    knownThreads.find((thread) => thread.id === chat.threadId)?.environmentId ??
    null;
  if (machine === null)
    return { environmentId: localEnvironmentId ?? HUB_ONLY_ENVIRONMENT, live: false };
  if (connectedEnvironmentIds.includes(machine)) return { environmentId: machine, live: true };
  return waitedForConnect ? { environmentId: machine, live: false } : null;
}
