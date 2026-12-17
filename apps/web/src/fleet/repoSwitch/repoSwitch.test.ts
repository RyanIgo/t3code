import { describe, expect, it } from "vite-plus/test";

import { repoChoices } from "./repoSwitch";

const repos = [{ app: "Precon" }, { app: "BizDev" }];

describe("repoChoices", () => {
  it("lists every repo in the home's order", () => {
    expect(repoChoices(repos, "Precon")).toEqual(["Precon", "BizDev"]);
  });

  it("keeps the current repo before the home lists it", () => {
    expect(repoChoices([], "Precon")).toEqual(["Precon"]);
  });
});
