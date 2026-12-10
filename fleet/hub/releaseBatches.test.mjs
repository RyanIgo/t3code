import { describe, expect, it } from "vite-plus/test";

import { batchClearance, itemPassed } from "./releaseBatches.mjs";

describe("release batch clearance (#65, the script gate)", () => {
  const chats = (batch, deploys = []) => ({ "chat-1": { batches: [batch], deploys } });

  it("clears an approved batch that's unused or bound to the running deploy", () => {
    expect(
      batchClearance(chats({ id: "b1", number: 1, status: "approved", deploy: null }), "b1"),
    ).toMatchObject({
      ok: true,
      threadId: "chat-1",
    });
    expect(
      batchClearance(
        chats({ id: "b1", number: 1, status: "approved", deploy: "d1" }, [
          { id: "d1", status: "running" },
        ]),
        "b1",
      ).ok,
    ).toBe(true);
  });

  it("refuses a proposed, declined or used batch, and an unknown id", () => {
    for (const status of ["proposed", "declined", "used", "withdrawn"])
      expect(batchClearance(chats({ id: "b1", number: 1, status }), "b1")).toMatchObject({
        ok: false,
        error: expect.stringContaining(status),
      });
    expect(batchClearance(chats({ id: "b1", number: 1, status: "approved" }), "zz").ok).toBe(false);
  });

  it("an item has passed when Done, not when closed as Won't do", () => {
    expect(itemPassed({ status: "done" })).toBe(true);
    expect(itemPassed({ status: "test" })).toBe(false);
    expect(itemPassed({ status: "done", wontDo: { reason: "x" } })).toBe(false);
  });
});
