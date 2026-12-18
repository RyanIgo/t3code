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
  /** Passed and not live yet (the Deploys card's rule); older hubs leave it out. */
  ready: Schema.optional(Schema.Number),
});
const CrewMember = Schema.Struct({
  thread: Schema.String,
  title: Schema.optional(Schema.String),
  kind: Schema.String,
  item: Schema.optional(Schema.Number),
  on: Schema.optional(Schema.String),
  state: Schema.String,
  asks: Schema.optional(Schema.Number),
});
const ItemTitle = Schema.Struct({ number: Schema.Number, title: Schema.String });
const HomeChat = Schema.Struct({
  threadId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  /** With no title (no machine reports the chat any more): the Work Item that names it. */
  about: Schema.optional(ItemTitle),
  app: Schema.NullOr(Schema.String),
  counts: Counts,
  needsYou: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      number: Schema.Number,
      title: Schema.String,
      why: Schema.String,
      urgent: Schema.Boolean,
      /** how many questions the row holds (Agent asks can hold several); older hubs leave it out. */
      questions: Schema.optional(Schema.Number),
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
  /** the chat's real last activity (messages, runs, any item change); older hubs omit it. */
  activeAt: Schema.optional(Schema.NullOr(Schema.String)),
  // Who works for the chat (its helpers, release helper, auditor, background tasks), capped;
  // optional so an older hub's summary still reads.
  crew: Schema.optional(Schema.Array(CrewMember)),
  moreCrew: Schema.optional(Schema.Number),
  inWork: Schema.optional(Schema.Array(ItemTitle)),
  inTest: Schema.optional(Schema.Array(ItemTitle)),
  /** The dev thread a chat with no repo set works for. */
  parent: Schema.optional(Schema.String),
});
/** A chat's last Next line (whose move it is), from its end-of-turn check. */
const NextLine = Schema.Struct({
  kind: Schema.String,
  text: Schema.String,
  at: Schema.String,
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
    ready: Schema.optional(Schema.Number),
  }),
  /** Each chat's last Next line by thread id; older hubs leave it out. */
  next: Schema.optional(Schema.Record(Schema.String, NextLine)),
});
export type HomeChat = typeof HomeChat.Type;
export type CrewMember = typeof CrewMember.Type;
export type ItemTitle = typeof ItemTitle.Type;
export type NextLine = typeof NextLine.Type;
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
