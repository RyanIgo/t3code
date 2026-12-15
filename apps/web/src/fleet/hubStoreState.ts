import { Option, Schema } from "effect";
import { useSyncExternalStore } from "react";

import { hubStreamOpen } from "./hubEvents";
import { hubSmallSavesOn } from "./hubRealtime";
import { createHubResource } from "./hubResource";

/**
 * Fleet fork: whether the hub refuses saves because its database can't be reached (the hub's
 * read-only mode), read from GET /fleet/status, plus a save refused here a moment ago.
 */
export const HUB_READ_ONLY_FLAG = "9fc092eaec38";

/** The hub's answer to a save it refused while read-only (503). */
export const HUB_UNREACHABLE = "Hub database unreachable; nothing was saved";

export interface HubStoreState {
  readonly readOnly: boolean;
  /** When saves started being refused, if the hub says. */
  readonly since: string | null;
}

const Status = Schema.Struct({
  store: Schema.optional(
    Schema.Struct({
      readOnly: Schema.optional(Schema.Boolean),
      since: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
});
const decodeStatus = Schema.decodeUnknownOption(Status);

/** The store part of /fleet/status; null where the hub has no database store (or off the hub). */
export function parseHubStore(body: unknown): HubStoreState | null {
  const store = Option.getOrUndefined(decodeStatus(body))?.store;
  if (store === undefined) return null;
  return { readOnly: store.readOnly === true, since: store.since ?? null };
}

/** Re-read every 30 s and on the hub's events, so the banner clears itself when saves work. */
const STATUS_REFRESH_MS = 30_000;
const statusResource = createHubResource("/fleet/status", parseHubStore, null, STATUS_REFRESH_MS, {
  refreshWhen: () => statusPollDue(),
});

/**
 * While the live connection is up, the status isn't polled: a refused save shows the
 * banner and reads it at once. It polls again while a refusal or read-only state is showing (so
 * the banner clears itself), and whenever the connection is down.
 */
export function statusPollDue(
  input: {
    readonly small: boolean;
    readonly streamOpen: boolean;
    readonly refused: boolean;
    readonly readOnly: boolean;
  } = {
    small: hubSmallSavesOn(),
    streamOpen: hubStreamOpen(),
    refused: refusedAt !== null,
    readOnly: statusResource.current()?.readOnly === true,
  },
): boolean {
  return !input.small || !input.streamOpen || input.refused || input.readOnly;
}

let refusedAt: string | null = null;
const refusalListeners = new Set<() => void>();
function setRefusedAt(next: string | null) {
  if (next === refusedAt) return;
  refusedAt = next;
  for (const listener of refusalListeners) listener();
}

/** When a save was last refused as read-only; null once a save works. */
export const saveRefusedAt = (): string | null => refusedAt;

/** A save just came back refused: show the banner now and ask the hub for its state. */
export function noteSaveRefused(): void {
  setRefusedAt(new Date().toISOString());
  void statusResource.refresh();
}

/** A save just worked, so saves aren't refused any more. */
export function noteSaveWorked(): void {
  setRefusedAt(null);
}

const FORCE_KEY = "t3.fleet.hubReadOnly";

/**
 * Dev builds only: `?hubReadOnly=1` shows the banner without breaking the database, for the
 * rest of the tab's visit; `?hubReadOnly=0` ends it.
 */
export function forcedReadOnly(
  search: string,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null,
): boolean {
  const asked = new URLSearchParams(search).get("hubReadOnly");
  if (storage === null) return asked === "1";
  if (asked === "1") storage.setItem(FORCE_KEY, "1");
  if (asked === "0") storage.removeItem(FORCE_KEY);
  return storage.getItem(FORCE_KEY) === "1";
}

let forced: boolean | null = null;
function forcedHere(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  forced ??= forcedReadOnly(window.location.search, window.sessionStorage ?? null);
  return forced;
}

/**
 * Whether to show the banner, and the time what's on screen is current as of. A refusal holds
 * the banner until a status read after it says saves work.
 */
export function readOnlyBanner(input: {
  readonly forced: boolean;
  readonly state: HubStoreState | null;
  readonly lastOkAt: number | null;
  readonly refusedAt: string | null;
  readonly fallbackAt: string;
}): { readonly since: string } | null {
  const { state, refusedAt: refused } = input;
  const clearedSinceRefusal =
    refused !== null &&
    state !== null &&
    !state.readOnly &&
    input.lastOkAt !== null &&
    input.lastOkAt > Date.parse(refused);
  const refusing = refused !== null && !clearedSinceRefusal;
  if (!input.forced && state?.readOnly !== true && !refusing) return null;
  return { since: state?.since ?? refused ?? input.fallbackAt };
}

/** The banner's state for this screen; null when saves work. */
export function useHubReadOnly(fallbackAt: string): { readonly since: string } | null {
  const state = statusResource.useValue();
  const { lastOkAt } = statusResource.useStatus();
  const refused = useSyncExternalStore(
    (listener) => {
      refusalListeners.add(listener);
      return () => refusalListeners.delete(listener);
    },
    () => refusedAt,
    () => refusedAt,
  );
  return readOnlyBanner({ forced: forcedHere(), state, lastOkAt, refusedAt: refused, fallbackAt });
}
