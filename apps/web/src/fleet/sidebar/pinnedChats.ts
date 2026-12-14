import { Option, Schema } from "effect";
import { useSyncExternalStore } from "react";

import { createHubResource } from "../hubResource";
import { postHub } from "../hubPost";

/**
 * Fleet fork: the chats pinned to the sidebar's Pinned view. Kept on the hub per person
 * (GET|POST /fleet/pins, fleet/hub/pins.mjs), so the phone and the computer share them.
 */
export interface PinnedThreadRef {
  readonly environmentId: string;
  readonly threadId: string;
}

const Pins = Schema.Struct({
  pins: Schema.Array(Schema.Struct({ environmentId: Schema.String, threadId: Schema.String })),
});
const decode = Schema.decodeUnknownOption(Pins);
const EMPTY: readonly PinnedThreadRef[] = [];

const resource = createHubResource(
  "/fleet/pins",
  (body) =>
    Option.match(decode(body), {
      onNone: () => EMPTY,
      onSome: (value) =>
        value.pins.map((pin) => ({ environmentId: pin.environmentId, threadId: pin.threadId })),
    }),
  EMPTY,
  60_000,
  { live: true },
);

const samePin = (a: PinnedThreadRef, b: PinnedThreadRef) =>
  a.environmentId === b.environmentId && a.threadId === b.threadId;

/** The list after a change, as the hub will make it: shown at once, before the hub answers. */
export function applyPinChange(
  pins: readonly PinnedThreadRef[],
  change:
    | { readonly action: "pin" | "unpin"; readonly ref: PinnedThreadRef }
    | { readonly action: "reorder"; readonly order: readonly PinnedThreadRef[] },
): readonly PinnedThreadRef[] {
  if (change.action !== "reorder") {
    const { ref } = change;
    if (change.action === "unpin") return pins.filter((pin) => !samePin(pin, ref));
    return pins.some((pin) => samePin(pin, ref)) ? pins : [...pins, ref];
  }
  const named = change.order.filter((ref) => pins.some((pin) => samePin(pin, ref)));
  const unique = named.filter((ref, index) => named.findIndex((r) => samePin(r, ref)) === index);
  return [...unique, ...pins.filter((pin) => !unique.some((ref) => samePin(ref, pin)))];
}

// What the person just did, shown until the hub's own list comes back.
let pending: readonly PinnedThreadRef[] | null = null;
const pendingListeners = new Set<() => void>();
const setPending = (next: readonly PinnedThreadRef[] | null) => {
  pending = next;
  for (const listener of pendingListeners) listener();
};
const subscribePending = (listener: () => void) => {
  pendingListeners.add(listener);
  return () => pendingListeners.delete(listener);
};

async function change(body: Parameters<typeof applyPinChange>[1]) {
  setPending(applyPinChange(pending ?? resource.current(), body));
  try {
    await postHub("/fleet/pins", body);
  } finally {
    await resource.refresh();
    setPending(null);
  }
}

/**
 * The person's pinned chats, in their order, with pin, unpin and reorder.
 * @public The card preview's "Pin to sidebar" uses it too.
 */
export function usePinnedChats() {
  const saved = resource.useValue();
  const optimistic = useSyncExternalStore(
    subscribePending,
    () => pending,
    () => pending,
  );
  const pins = optimistic ?? saved;
  return {
    pins,
    isPinned: (ref: PinnedThreadRef) => pins.some((pin) => samePin(pin, ref)),
    pin: (ref: PinnedThreadRef) => change({ action: "pin", ref }),
    unpin: (ref: PinnedThreadRef) => change({ action: "unpin", ref }),
    reorder: (order: readonly PinnedThreadRef[]) => change({ action: "reorder", order }),
  } as const;
}
