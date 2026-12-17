// What Rigo's Deploy press sends, and a release proposed before the rolling one, for the tests.
import { nextRelease } from "../nextRelease.mjs";
import { makeBatch } from "../releaseBatches.mjs";

/** The press on the Next release, as the Deploys view shows it for `state`. */
export function pressNext(state, over = {}) {
  const { number, items } = nextRelease(state);
  return { op: "deploy-request", urgency: "now", release: number, items, ...over };
}

/** The press on release `number`, made before the rolling one. */
export const pressRelease = (state, number, over = {}) => ({
  op: "deploy-request",
  urgency: "now",
  release: number,
  items: state.batches.find((batch) => batch.number === number).items,
  ...over,
});

/** `state` with `items` in a release that waits for Rigo's Approve. */
export function proposed(state, items, at, { summary = "Release", by = "agent" } = {}) {
  const next = structuredClone(state);
  makeBatch(next, { at, id: `b-${at}`, by, items, summary });
  next.version += 1;
  return next;
}
