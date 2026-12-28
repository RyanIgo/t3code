import { expect, it } from "vite-plus/test";

import { cardContext } from "./cardContext.mjs";
import { changeItems } from "./workItems.mjs";

const at = "2026-12-16T10:00:00.000Z";

it("keeps three clean lines, and only minutes that make sense", () => {
  expect(
    cardContext({
      why: " It   unblocks go-live ",
      background: ["a", " ", "b", "c", "d"],
      minutes: "3",
    }),
  ).toEqual({ why: "It unblocks go-live", background: ["a", "b", "c"], minutes: 3 });
  expect(cardContext({ background: "one\ntwo", minutes: "soon" })).toEqual({
    background: ["one", "two"],
  });
  expect(cardContext({})).toEqual({});
});

it("a question on Agent asks carries its background", () => {
  const { state, error } = changeItems(
    undefined,
    {
      op: "ask-general",
      type: "question",
      text: "What happens to the 2 files?",
      options: ["Flag them: go-live goes ahead", "Hold: go-live waits"],
      rec: "Flag them",
      changes: "Whether go-live waits",
      background: ["Both reads fail partway."],
    },
    { at, by: "agent", id: "q1", actor: "t1", owner: "t1" },
  );
  expect(error).toBeUndefined();
  expect(state.generalAsks.comments[0]).toMatchObject({
    background: ["Where it sits: this chat's Agent asks (no one item)", "Both reads fail partway."],
    rec: "Flag them",
  });
});
