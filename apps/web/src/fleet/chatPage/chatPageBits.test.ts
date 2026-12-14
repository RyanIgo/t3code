import { describe, expect, it } from "vite-plus/test";

import { guideRoleLine, pullRequestJustMerged } from "./chatPageBits";

describe("pullRequestJustMerged", () => {
  it("closes a tab that watched its PR go from open to merged", () => {
    expect(pullRequestJustMerged("open", "merged")).toBe(true);
  });

  it("keeps a tab opened on a PR that was already merged or closed", () => {
    expect(pullRequestJustMerged(null, "merged")).toBe(false);
    expect(pullRequestJustMerged("merged", "merged")).toBe(false);
    expect(pullRequestJustMerged("closed", "merged")).toBe(false);
    expect(pullRequestJustMerged("open", "closed")).toBe(false);
    expect(pullRequestJustMerged("open", "open")).toBe(false);
  });
});

describe("guideRoleLine", () => {
  const ticketChat = {
    group: "tickets",
    app: "cfe-drawings",
    label: "Export drops alternates",
  } as const;

  it("keeps only the role under the breadcrumb, which names the repo, ticket and chat", () => {
    expect(guideRoleLine({ onHub: true, chat: ticketChat, namedAbove: true })).toBe("Ticket agent");
    expect(
      guideRoleLine({
        onHub: true,
        chat: { group: "developer", app: "cfe-drawings", label: "Dev" },
        namedAbove: true,
      }),
    ).toBe("Developer");
  });

  it("still names the repo and ticket where no breadcrumb is above", () => {
    expect(guideRoleLine({ onHub: true, chat: ticketChat, namedAbove: false })).toBe(
      "Ticket agent · cfe-drawings · Export drops alternates",
    );
  });

  it("says when the role is unknown", () => {
    expect(guideRoleLine({ onHub: false, chat: null, namedAbove: true })).toBe(
      "Agent role unknown (not opened from the hub)",
    );
    expect(guideRoleLine({ onHub: true, chat: null, namedAbove: true })).toBe("No agent role");
  });
});
