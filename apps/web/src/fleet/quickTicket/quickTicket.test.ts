import { describe, expect, it } from "vite-plus/test";

import { parseHubRepos, repoParts, ticketRepo, ticketStartLine } from "./quickTicket";

describe("quick ticket", () => {
  it("reads the hub's repo list, keeping the GitHub repo only when it looks like owner/name", () => {
    expect(
      parseHubRepos({
        projects: [
          { app: "BizDev Leads", repo: "cfevans/cfe-bizdev" },
          { app: "Data warehouse", repo: "nope" },
          { app: "" },
          { app: "Precon" },
        ],
      }),
    ).toEqual([
      { app: "BizDev Leads", repo: "cfevans/cfe-bizdev" },
      { app: "Data warehouse", repo: null },
      { app: "Precon", repo: null },
    ]);
    expect(parseHubRepos("<html>")).toEqual([]);
  });
  it("splits owner/name and writes the start line the repo page uses", () => {
    expect(repoParts("cfevans/cfe-bizdev")).toEqual({ owner: "cfevans", name: "cfe-bizdev" });
    expect(repoParts("cfevans")).toBeNull();
    expect(
      ticketStartLine({ id: "ab12", app: "BizDev Leads", type: "hotfix", title: "Map is blank" }),
    ).toBe(
      'Ticket ab12 on BizDev Leads (Hot fix): Map is blank. Take it with `node ~/.claude/skills/dev-desk/desk.mjs ticket take ab12`, then follow "Tickets" in the dev-desk skill.',
    );
  });
  it("links the pictures sent with a ticket in its start line", () => {
    expect(
      ticketStartLine({
        id: "ab12",
        app: "Precon",
        type: "issue",
        title: "Report missing",
        images: ["0123456789abcdef01234567.jpg"],
        origin: "https://hub.example",
      }),
    ).toMatch(
      /\nPictures sent with it: https:\/\/hub\.example\/fleet\/workpages\/images\/0123456789abcdef01234567\.jpg$/,
    );
  });
  it("starts from the repo page's repo until another is picked (#56)", () => {
    const bizdev = { app: "BizDev Leads", repo: "cfevans/cfe-bizdev" };
    const precon = { app: "Precon", repo: null };
    expect(ticketRepo([bizdev, precon], null, "Precon")).toBe(precon);
    expect(ticketRepo([bizdev, precon], bizdev, "Precon")).toBe(bizdev);
    expect(ticketRepo([], null, "Precon")).toBeNull();
    expect(ticketRepo([bizdev], null, undefined)).toBeNull();
  });
});
