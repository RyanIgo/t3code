import { Option, Schema } from "effect";

import { createHubResource } from "../hubResource";

/**
 * Fleet fork (#27): the hub's GET /fleet/needs (fleet/hub/needs.mjs), everything agents raised to
 * Rigo across every chat — approvals, questions, being stuck, issues, failed deploys.
 */
const Need = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  app: Schema.NullOr(Schema.String),
  item: Schema.NullOr(
    Schema.Struct({ id: Schema.String, number: Schema.Number, title: Schema.String }),
  ),
  deploy: Schema.optional(Schema.String),
  kind: Schema.Literals(["stuck", "approval", "question", "issue"]),
  urgent: Schema.Boolean,
  /** Whether Rigo can act on it from his phone (#2); older hubs leave it out. */
  where: Schema.optional(Schema.Literals(["phone", "computer"])),
  text: Schema.String,
  options: Schema.Array(Schema.String),
  at: Schema.String,
  /** The chat moved on since this was raised (#6); older hubs leave it out. */
  maybeSettled: Schema.optional(Schema.Boolean),
});
const Needs = Schema.Struct({ needs: Schema.Array(Need), snoozed: Schema.Number });
export type Need = typeof Need.Type;
export { Need as NeedSchema };
export type NeedsList = typeof Needs.Type;

const EMPTY: NeedsList = { needs: [], snoozed: 0 };
const decode = Schema.decodeUnknownOption(Needs);
const resource = createHubResource(
  "/fleet/needs",
  (body) => Option.getOrElse(decode(body), () => EMPTY),
  EMPTY,
  15_000,
);

/** The Needs you list; empty off the hub. Refreshes every 15 s. */
export const useNeeds = resource.useValue;
export const refreshNeeds = resource.refresh;

export const NEED_LABEL: Record<Need["kind"], string> = {
  approval: "Approval",
  question: "Question",
  stuck: "Stuck",
  issue: "Issue",
};
