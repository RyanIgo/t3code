import { Option, Schema } from "effect";

import { createHubResource } from "../hubResource";

/**
 * Fleet fork (#16): the hub's GET /fleet/items-home (fleet/hub/itemsHome.mjs), where Rigo stands
 * across every chat's Work Items, grouped by repo.
 */
const Counts = Schema.Struct({
  needsYou: Schema.Number,
  test: Schema.Number,
  agent: Schema.Number,
  added: Schema.Number,
  done: Schema.Number,
  toDeploy: Schema.Number,
});
const HomeChat = Schema.Struct({
  threadId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  app: Schema.NullOr(Schema.String),
  counts: Counts,
  needsYou: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      number: Schema.Number,
      title: Schema.String,
      why: Schema.String,
      urgent: Schema.Boolean,
    }),
  ),
  deploy: Schema.NullOr(
    Schema.Struct({
      status: Schema.String,
      at: Schema.String,
      urgency: Schema.optional(Schema.String),
    }),
  ),
  lastAt: Schema.NullOr(Schema.String),
});
const ItemsHome = Schema.Struct({
  repos: Schema.Array(
    Schema.Struct({ app: Schema.NullOr(Schema.String), chats: Schema.Array(HomeChat) }),
  ),
  totals: Schema.Struct({
    needsYou: Schema.Number,
    test: Schema.Number,
    agent: Schema.Number,
    toDeploy: Schema.Number,
  }),
});
export type HomeChat = typeof HomeChat.Type;
export type ItemsHomeView = typeof ItemsHome.Type;

const decode = Schema.decodeUnknownOption(ItemsHome);
const resource = createHubResource<ItemsHomeView | null>(
  "/fleet/items-home",
  (body) => Option.getOrNull(decode(body)),
  null,
  20_000,
  { live: true },
);

/** Where Rigo stands across all chats; null off the hub or until it loads. Refreshes every 20 s. */
export const useItemsHome = resource.useValue;
