import { describe, expect, it } from "vite-plus/test";

import { repoCompare, savedRepoOrder, setRepoOrder } from "./repoOrder.mjs";

const inOrder = (saved, apps) => apps.toSorted(repoCompare(saved));

describe("repoCompare", () => {
  it.each([
    ["no saved order is A to Z", [], ["Precon", "BizDev", "admin"], ["admin", "BizDev", "Precon"]],
    ["the saved order wins", ["Precon", "BizDev"], ["BizDev", "Precon"], ["Precon", "BizDev"]],
    [
      "new repos go last, A to Z",
      ["Precon"],
      ["Zed", "Alpha", "Precon"],
      ["Precon", "Alpha", "Zed"],
    ],
    [
      "a removed repo changes nothing",
      ["Gone", "Precon"],
      ["Alpha", "Precon"],
      ["Precon", "Alpha"],
    ],
  ])("%s", (_name, saved, apps, expected) => {
    expect(inOrder(saved, apps)).toEqual(expected);
  });
});

describe("setRepoOrder", () => {
  it("saves each repo once, keeps the other settings, and an empty list clears it", () => {
    const doc = { hubSettings: { auditor: { thread: "t" } } };
    expect(setRepoOrder(doc, { apps: ["B", "A", "B"] }, "now")).toEqual({ apps: ["B", "A"] });
    expect(savedRepoOrder(doc)).toEqual(["B", "A"]);
    setRepoOrder(doc, { apps: [] }, "now");
    expect(savedRepoOrder(doc)).toEqual([]);
    expect(doc).toEqual({ hubSettings: { auditor: { thread: "t" } } });
  });

  it.each([null, {}, { apps: "A" }, { apps: [1] }, { apps: [" "] }])("refuses %j", (body) => {
    const doc = {};
    expect(setRepoOrder(doc, body, "now").error).toBeTruthy();
    expect(doc).toEqual({});
  });
});
