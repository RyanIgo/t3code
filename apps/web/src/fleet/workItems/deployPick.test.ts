import { describe, expect, it } from "vite-plus/test";

import { newestWaitingBatch, parseItemsMeta } from "./workItems";

// on 2026-12-14 the Deploy press landed on batch #5 (approved, left behind) instead of #11.
describe("#110: the batch a Deploy press names", () => {
  const meta = (batches: ReadonlyArray<Record<string, unknown>>) =>
    parseItemsMeta({ items: [], deploys: [], batches });
  const batch = (number: number, status: string, deploy: string | null = null) => ({
    id: `b${number}`,
    number,
    status,
    items: [number],
    deploy,
  });

  it("is the newest waiting batch, never an older approved one", () => {
    const { batches } = meta([
      batch(5, "approved"),
      batch(6, "used", "d33"),
      batch(11, "proposed"),
    ]);
    expect(newestWaitingBatch(batches)?.number).toBe(11);
    expect(
      newestWaitingBatch(meta([batch(11, "approved"), batch(12, "approved")]).batches)?.number,
    ).toBe(12);
  });

  it("skips one already bound to a deploy, and is null when nothing waits", () => {
    expect(
      newestWaitingBatch(meta([batch(5, "approved"), batch(6, "approved", "d1")]).batches)?.number,
    ).toBe(5);
    expect(newestWaitingBatch(meta([batch(6, "used", "d1")]).batches)).toBeNull();
  });

  it("reads a superseded batch as closed, not as waiting for Rigo", () => {
    const { batches } = meta([batch(5, "superseded")]);
    expect(batches[0]?.status).toBe("superseded");
    expect(newestWaitingBatch(batches)).toBeNull();
  });
});
