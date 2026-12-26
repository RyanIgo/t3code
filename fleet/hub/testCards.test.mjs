// #82: every test card names its build (commit) and its preview; production links are refused
// unless the item went out in a deployed release batch.
import { describe, expect, it } from "vite-plus/test";

import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems, isProductionUrl } from "./workItems.mjs";

let n = 0;
const ctx = (extra = {}) => ({
  at: `2026-12-10T10:00:${String(n).padStart(2, "0")}Z`,
  by: "agent",
  id: `c${++n}`,
  ...extra,
});
const item = () => changeItems(emptyItems(), { op: "create", title: "Header" }, ctx()).state;
const card = (extra) => ({ op: "comment", item: 1, kind: "test", text: "Header fits", ...extra });
const PREVIEW = "https://rigo-hp-envy-te01-3xxx.tail0392d7.ts.net:8740/items";

describe("test cards name their build and preview (#82)", () => {
  it("refuses a card without a build, saying what's missing", () => {
    const { error } = changeItems(item(), card({ preview: PREVIEW }), ctx());
    expect(error).toBe("A test card needs the build it checks (--build <commit sha>).");
  });

  it("refuses a card without a preview, saying what's missing", () => {
    const { error } = changeItems(item(), card({ build: "a1b2c3d" }), ctx());
    expect(error).toBe("A test card needs the preview it runs on (--preview <url>).");
  });

  it("names both when both are missing", () => {
    expect(changeItems(item(), card(), ctx()).error).toBe(
      "A test card needs the build it checks (--build <commit sha>) and the preview it runs on (--preview <url>).",
    );
  });

  it("refuses a build that isn't a commit and a preview that isn't a link", () => {
    expect(changeItems(item(), card({ build: "latest", preview: PREVIEW }), ctx()).error).toMatch(
      /--build is a commit sha/,
    );
    expect(
      changeItems(item(), card({ build: "a1b2c3d", preview: "the preview" }), ctx()).error,
    ).toMatch(/--preview is a link/);
  });

  it("refuses a production link while the item isn't in a deployed batch", () => {
    for (const url of [
      "https://t3-hub.tail0392d7.ts.net/items",
      "https://precon.cfevans.com/jobs/1",
      "https://app.example.com/",
    ]) {
      const { error } = changeItems(
        item(),
        card({ build: "a1b2c3d", preview: url }),
        ctx({ productionHosts: ["precon.cfevans.com"] }),
      );
      expect(error).toMatch(/is production, and #1 isn't in a deployed release/);
    }
    // Approved but not yet deployed: still refused.
    const approved = { ...item(), batches: [{ id: "b1", status: "approved", items: [1] }] };
    expect(
      changeItems(approved, card({ build: "a1b2c3d", preview: "https://t3-hub.x.ts.net/" }), ctx())
        .error,
    ).toMatch(/is production/);
  });

  it("takes a production link once the item went out in a deployed batch", () => {
    const deployed = { ...item(), batches: [{ id: "b1", status: "used", items: [1] }] };
    const result = changeItems(
      deployed,
      card({ build: "A1B2C3D", preview: "https://t3-hub.tail0392d7.ts.net/items" }),
      ctx(),
    );
    expect(result.error).toBeUndefined();
    expect(result.comment).toMatchObject({
      build: "a1b2c3d",
      preview: "https://t3-hub.tail0392d7.ts.net/items",
    });
  });

  it("keeps build and preview on the card, and a replacement can't drop them", () => {
    let result = changeItems(item(), card({ build: "a1b2c3d", preview: PREVIEW }), ctx());
    expect(result.comment).toMatchObject({ build: "a1b2c3d", preview: PREVIEW });
    const test = result.comment.id;
    const replaced = changeItems(
      result.state,
      { op: "replace-test", item: 1, test, text: "Header still fits", build: "b2c3d4e" },
      ctx(),
    );
    expect(replaced.comment ?? replaced.item.comments.find((c) => c.id === test)).toMatchObject({
      build: "b2c3d4e",
      preview: PREVIEW,
    });
    result = changeItems(
      replaced.state,
      { op: "replace-test", item: 1, test, preview: "https://t3-hub.tail0392d7.ts.net/" },
      ctx(),
    );
    expect(result.error).toMatch(/is production/);
    // A card from before #82 needs both before it can be replaced.
    const legacy = structuredClone(replaced.state);
    const old = legacy.items[0].comments.find((c) => c.id === test);
    delete old.build;
    delete old.preview;
    expect(
      changeItems(legacy, { op: "replace-test", item: 1, test, text: "x" }, ctx()).error,
    ).toMatch(/needs the build it checks .* and the preview/);
  });

  it("tells previews from production", () => {
    expect(isProductionUrl("http://localhost:5293/x")).toBe(false);
    expect(isProductionUrl("http://127.0.0.1:3790/")).toBe(false);
    expect(isProductionUrl(PREVIEW)).toBe(false);
    expect(isProductionUrl("http://100.101.1.2:8740/")).toBe(false);
    expect(isProductionUrl("https://t3-hub.tail0392d7.ts.net/")).toBe(true);
    expect(isProductionUrl("https://precon.cfevans.com/")).toBe(true);
    expect(isProductionUrl("https://box.ts.net/", ["box"])).toBe(true);
  });

  it("takes a card on a repo's named public test site, and keeps it a preview card (#207)", () => {
    const hosts = {
      productionHosts: ["precon.cfevans.com"],
      testHosts: ["precon-next.cfevans.com"],
    };
    const result = changeItems(
      item(),
      card({ build: "a1b2c3d", preview: "https://precon-next.cfevans.com/jobs/4" }),
      ctx(hosts),
    );
    expect(result.error).toBeUndefined();
    expect(result.comment.type).not.toBe("post-release");
    // Without the test site (flag off), the same link is production.
    expect(
      changeItems(
        item(),
        card({ build: "a1b2c3d", preview: "https://precon-next.cfevans.com/jobs/4" }),
        ctx({ productionHosts: ["precon.cfevans.com"] }),
      ).error,
    ).toMatch(/is production/);
  });

  it("a test site never lets a live host or another public host through (#207)", () => {
    const tests = ["precon-next.cfevans.com"];
    expect(isProductionUrl("https://PRECON-NEXT.cfevans.com/", [], tests)).toBe(false);
    expect(isProductionUrl("https://precon.cfevans.com/", ["precon.cfevans.com"], tests)).toBe(
      true,
    );
    expect(isProductionUrl("https://x.precon-next.cfevans.com/", [], tests)).toBe(true);
    expect(
      isProductionUrl(
        "https://precon.cfevans.com/",
        ["precon.cfevans.com"],
        ["precon.cfevans.com"],
      ),
    ).toBe(true);
  });
});
