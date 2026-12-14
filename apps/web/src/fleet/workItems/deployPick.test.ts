import { describe, expect, it } from "vite-plus/test";

import { parseItemsMeta, pressBatch } from "./workItems";

// On 2026-12-14 a Deploy press landed on batch #5 (approved, left behind) instead of #11.
describe("the batch a Deploy press names", () => {
  const meta = (body: Record<string, unknown>) =>
    parseItemsMeta({ items: [], deploys: [], ...body });

  it("is exactly the batch the hub's gate picked, not the newest approved in the list", () => {
    // #4 approved, #5 stale (the hub reads it as superseded), the gate picked #4.
    const view = meta({
      batches: [
        { id: "b4", number: 4, status: "approved", items: [4], deploy: null },
        { id: "b5", number: 5, status: "superseded", items: [95], deploy: null },
        { id: "b6", number: 6, status: "used", items: [95], deploy: "d1" },
      ],
      deployGate: { batch: "b4", batchNumber: 4, unpassed: [], blockers: [] },
    });
    expect(pressBatch(view.deployGate, false)).toBe("b4");
  });

  it("names none when expediting, or when nothing waits", () => {
    const gate = { batch: "b4", batchNumber: 4, unpassed: [], blockers: [] };
    expect(pressBatch(gate, true)).toBeNull();
    expect(pressBatch({ ...gate, batch: null, batchNumber: null }, false)).toBeNull();
  });

  it("reads a superseded batch as closed, not as waiting for Rigo", () => {
    const view = meta({ batches: [{ id: "b5", number: 5, status: "superseded", items: [95] }] });
    expect(view.batches[0]?.status).toBe("superseded");
  });
});
