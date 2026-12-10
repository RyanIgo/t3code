import { describe, expect, it } from "vite-plus/test";

import { retiredPageForward } from "./retiredPages.mjs";

describe("retired hub pages (#99)", () => {
  it("forwards the repo list and Machines to T3's screens", () => {
    expect(retiredPageForward("/fleet/repos")).toBe("/hub/overview");
    expect(retiredPageForward("/fleet/machines")).toBe("/hub/machines");
  });

  it("forwards a repo page to the T3 repo page through the home's repo link", () => {
    expect(retiredPageForward("/fleet/project", "?app=BizDev%20Leads")).toBe(
      "/hub/overview?open=repo%3ABizDev%20Leads",
    );
    expect(retiredPageForward("/fleet/project", "")).toBe("/hub/overview");
  });

  it("leaves every other path alone", () => {
    expect(retiredPageForward("/fleet/how")).toBeNull();
    expect(retiredPageForward("/fleet/projects")).toBeNull();
  });
});
