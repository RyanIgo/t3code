import { describe, expect, it } from "vite-plus/test";

import {
  appForName,
  legacyRepoLink,
  nameFromRepo,
  nameFromTitle,
  repoAddress,
  repoAddressOf,
  repoName,
} from "./repoAddress";

// The hub's repo pages as /fleet/home lists them (titles and GitHub repos as of 2026-12-10).
const REPOS = [
  { app: "Precon", repo: "cfevans/cfe-drawings" },
  { app: "Dev platform (T3 + agents)", repo: "RyanIgo/t3code" },
  { app: "Data warehouse & company connectors", repo: "cfevans/cfe-data-warehouse" },
  { app: "Legacy apps", repo: null },
];
const OLD_PATH = (app: string, hash = "") => `/fleet/project?app=${encodeURIComponent(app)}${hash}`;

describe("repo page name", () => {
  it("is the GitHub repo's name", () => {
    expect(repoName({ app: "Precon", repo: "cfevans/cfe-drawings" })).toBe("cfe-drawings");
    expect(repoName({ app: "Dev platform (T3 + agents)", repo: "RyanIgo/t3code" })).toBe("t3code");
    expect(nameFromRepo("https://github.com/cfevans/Custom.git")).toBe("custom");
    expect(nameFromRepo("cfevans/mcp-server/")).toBe("mcp-server");
  });

  it("falls back to the page title in lower case with dashes when no repo is set", () => {
    expect(repoName({ app: "Legacy apps", repo: null })).toBe("legacy-apps");
    expect(repoName({ app: "Data warehouse & company connectors" })).toBe(
      "data-warehouse-company-connectors",
    );
    expect(nameFromTitle("  Dev platform (T3 + agents) ")).toBe("dev-platform-t3-agents");
    expect(repoName({ app: "!!!", repo: "" })).toBe("repo");
  });

  it("builds the address, with a ticket open on it", () => {
    expect(repoAddress("cfe-drawings")).toBe("/repos/cfe-drawings");
    expect(repoAddress("cfe-drawings", "k1")).toBe("/repos/cfe-drawings/tickets/k1");
    expect(repoAddressOf(REPOS, "Precon", "all")).toBe("/repos/cfe-drawings/tickets/all");
    expect(repoAddressOf(REPOS, "Legacy apps")).toBe("/repos/legacy-apps");
    // A repo the list doesn't have yet still gets an address from its title.
    expect(repoAddressOf([], "BizDev Leads")).toBe("/repos/bizdev-leads");
  });

  it("finds the page an address names, by GitHub name, dashed title or title", () => {
    expect(appForName(REPOS, "cfe-drawings")).toBe("Precon");
    expect(appForName(REPOS, "T3code")).toBe("Dev platform (T3 + agents)");
    expect(appForName(REPOS, "legacy-apps")).toBe("Legacy apps");
    expect(appForName(REPOS, "precon")).toBe("Precon");
    expect(appForName(REPOS, "nope")).toBeNull();
  });
});

describe("older addresses forward to /repos/<name>", () => {
  const forward = (page: string, search: Parameters<typeof legacyRepoLink>[1]) => {
    const link = legacyRepoLink(page, search);
    return link ? repoAddressOf(REPOS, link.app, link.ticket) : null;
  };

  it("the full repo page: /hub/repos?path=…app=…", () => {
    expect(forward("repos", { path: OLD_PATH("Precon") })).toBe("/repos/cfe-drawings");
    expect(forward("repos", { path: OLD_PATH("Data warehouse & company connectors") })).toBe(
      "/repos/cfe-data-warehouse",
    );
  });

  it("the repo opened beside the home's list: /hub/overview?open=repo:…", () => {
    expect(forward("overview", { open: "repo:Precon" })).toBe("/repos/cfe-drawings");
    expect(forward("overview", { open: "steer:Precon" })).toBeNull();
    expect(forward("overview", { open: "repo:" })).toBeNull();
    expect(forward("overview", {})).toBeNull();
  });

  it("keeps the ticket of an old /fleet/project bookmark the hub forwarded (#99)", () => {
    const link = legacyRepoLink("overview", { open: "repo:Precon" }, "#ticket-k1");
    expect(link).toEqual({ app: "Precon", ticket: "k1" });
    expect(legacyRepoLink("overview", { open: "repo:Precon" }, "ticket-k1")?.ticket).toBe("k1");
    expect(legacyRepoLink("overview", { open: "repo:Precon" }, "#top")?.ticket).toBeNull();
  });

  it("the hub's own older page: …&view=classic", () => {
    expect(forward("repos", { path: OLD_PATH("Legacy apps"), view: "classic" })).toBe(
      "/repos/legacy-apps",
    );
  });

  it("a ticket: #ticket-x in the path, or &ticket=x", () => {
    expect(forward("repos", { path: OLD_PATH("Precon", "#ticket-k1") })).toBe(
      "/repos/cfe-drawings/tickets/k1",
    );
    expect(forward("repos", { path: OLD_PATH("Precon"), ticket: "k2" })).toBe(
      "/repos/cfe-drawings/tickets/k2",
    );
    expect(forward("repos", { path: OLD_PATH("Precon"), ticket: "all" })).toBe(
      "/repos/cfe-drawings/tickets/all",
    );
  });

  it("leaves every other hub address alone", () => {
    expect(forward("repos", {})).toBeNull();
    expect(forward("repos", { path: "/fleet/repos" })).toBeNull();
    expect(forward("repos", { path: "/fleet/project?x=1" })).toBeNull();
    expect(forward("items", { path: OLD_PATH("Precon") })).toBeNull();
  });

  it("round-trips the old address it replaces", () => {
    const old = new URL(
      `/hub/repos?path=${encodeURIComponent("/fleet/project?app=Precon")}&ticket=k1`,
      "http://hub",
    );
    expect(old.pathname).toBe("/hub/repos");
    expect(
      forward("repos", {
        path: old.searchParams.get("path") ?? "",
        ticket: old.searchParams.get("ticket") ?? "",
      }),
    ).toBe("/repos/cfe-drawings/tickets/k1");
  });
});
