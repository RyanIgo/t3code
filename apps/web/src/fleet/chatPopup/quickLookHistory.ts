/**
 * On the phone, Quick look adds a history entry of its own (same address, a marked state),
 * so the phone's back closes it instead of leaving the page under it.
 */
const MARK = "fleetQuickLook";

type HistoryLike = Pick<History, "state" | "pushState">;

export function pushQuickLook(history: HistoryLike): void {
  const state: unknown = history.state;
  history.pushState(
    { ...(typeof state === "object" && state !== null ? state : {}), [MARK]: true },
    "",
  );
}

export function isQuickLookEntry(state: unknown): boolean {
  return (
    typeof state === "object" && state !== null && (state as Record<string, unknown>)[MARK] === true
  );
}
