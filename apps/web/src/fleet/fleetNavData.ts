import { Option, Schema } from "effect";
import { createHubResource } from "./hubResource";

/**
 * Fleet fork: the hub lists its admin pages at /fleet/nav (fleet/hub/server.mjs, HUB_PAGES).
 * Only a build served by the hub gets an answer; anywhere else the list stays empty.
 */
const FleetNavItem = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  label: Schema.String,
  icon: Schema.optional(Schema.String),
  pinned: Schema.optional(Schema.Boolean),
});
export type FleetNavItem = typeof FleetNavItem.Type;

const decodeNav = Schema.decodeUnknownOption(Schema.Struct({ items: Schema.Array(FleetNavItem) }));

export function parseFleetNav(body: unknown): readonly FleetNavItem[] {
  return Option.match(decodeNav(body), {
    onNone: () => [],
    onSome: ({ items }) => items.filter((item) => item.path.startsWith("/fleet/")),
  });
}

const nav = createHubResource(
  "/fleet/nav",
  parseFleetNav,
  [] as readonly FleetNavItem[],
  undefined,
  { live: true },
);

export const useFleetNav = nav.useValue;

export function useFleetNavItem(id: string): FleetNavItem | undefined {
  return useFleetNav().find((item) => item.id === id);
}
