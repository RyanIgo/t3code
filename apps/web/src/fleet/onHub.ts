import { Option, Schema } from "effect";

import { setHubOwner } from "./hubQueryClient";
import { createHubResource } from "./hubResource";

/**
 * Fleet fork (#99): who this browser is on the hub (GET /fleet/whoami), the one check for
 * whether T3 was opened from the fleet hub. Off the hub the read answers HTML and stays off.
 */
const Whoami = Schema.Struct({ owner: Schema.optional(Schema.Boolean) });
const decodeWhoami = Schema.decodeUnknownOption(Whoami);
const OFF = { onHub: false, owner: false } as const;
/** #94: re-read every minute, so a failed first read recovers without a reload. */
const WHOAMI_REFRESH_MS = 60_000;
const whoami = createHubResource(
  "/fleet/whoami",
  (body) =>
    Option.match(decodeWhoami(body), {
      onNone: () => OFF,
      onSome: (me) => ({ onHub: true, owner: me.owner === true }),
    }),
  OFF,
  WHOAMI_REFRESH_MS,
  { legacy: true, onRead: (me) => setHubOwner(me.owner) },
);

/** Whether T3 is open from the fleet hub; false off it (and until the hub first answers). */
export const useOnHub = (): boolean => whoami.useSelect((me) => me.onHub);
/** Whether this viewer is one of the hub's owners (the release flags' Me stage). */
export const useHubOwner = (): boolean => whoami.useSelect((me) => me.owner);

/**
 * The whoami read itself, outside React.
 * @public Tests drive the owner check (and the Me-stage path choice) through it.
 */
export const whoamiRead = whoami;
