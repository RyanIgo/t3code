import { expect, it } from "vite-plus/test";

import { needAnswerBody } from "./needsData";

it("Deploy on a release sends exactly the items the entry listed", () => {
  const need = {
    batch: "next-72",
    release: { number: 72, items: [{ number: 140 }, { number: 176 }] },
    item: null,
  };
  expect(needAnswerBody(need, "Deploy")).toEqual({
    op: "deploy-request",
    urgency: "now",
    release: 72,
    items: [140, 176],
  });
});
