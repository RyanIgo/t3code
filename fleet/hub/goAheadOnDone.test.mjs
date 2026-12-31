import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const step = (state, body, at, by = "Rigo") => {
  const result = changeItems(state, body, { at, by, id: `h${at}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};

// A deploy stopped on Rigo's go-ahead, raised on an item that had already
// moved to Done once its plumbing check passed.
function heldOnDoneItem() {
  let state = step(
    emptyItems(),
    { op: "create", title: "Living docs in Postgres" },
    "2026-12-30T14:00:00Z",
  );
  state = step(state, { op: "status", item: 1, status: "done" }, "2026-12-30T14:30:00Z", "agent");
  const at = "2026-12-30T15:00:54Z";
  state = {
    ...state,
    deploys: [
      {
        id: "auto-111",
        number: 1,
        status: "running",
        steps: [],
        items: [1],
        prs: [],
        requestedAt: at,
        startedAt: at,
      },
    ],
  };
  return step(
    state,
    { op: "deploy-wait", item: 1, text: "Release 111 adds four new database tables" },
    "2026-12-30T15:01:28Z",
    "agent",
  );
}

describe("a deploy stopped on Rigo's go-ahead", () => {
  const options = { clean: true, rules: true };
  const now = Date.parse("2026-12-31T09:00:00Z");

  it("lists on Needs you with Approve and Decline even when its item is Done", () => {
    const state = heldOnDoneItem();
    expect(state.items[0].status).toBe("done");
    const { needs } = needsList({ dev: state }, new Map(), now, new Map(), [], {
      ...options,
      holdsAlways: true,
    });
    const hold = needs.find((need) => need.item?.number === 1);
    expect(hold?.text).toMatch(/^Go-ahead to deploy: Release 111/);
    expect(hold?.options).toEqual(["Approve", "Decline"]);
    expect(hold?.where).toBe("phone");
  });

  it("stays off with the flag off, as before", () => {
    const { needs } = needsList({ dev: heldOnDoneItem() }, new Map(), now, new Map(), [], options);
    expect(needs.some((need) => need.item?.number === 1)).toBe(false);
  });

  it("leaves once Rigo answers it", () => {
    const answered = step(
      heldOnDoneItem(),
      { op: "block-answer", item: 1, answer: "Approve" },
      "2026-12-31T09:01:00Z",
    );
    const { needs } = needsList({ dev: answered }, new Map(), now, new Map(), [], {
      ...options,
      holdsAlways: true,
    });
    expect(needs.some((need) => need.item?.number === 1)).toBe(false);
  });
});
