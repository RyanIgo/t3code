import { expect, it } from "vite-plus/test";

import { itemPullRequests } from "./desk.mjs";

it("adds same-repo PRs that name the issue in their title to the ones that close it", () => {
  const pr = (number, title, repo = "cfevans/cfe-drawings") => ({
    number,
    title,
    url: `https://github.com/${repo}/pull/${number}`,
    repository: { nameWithOwner: repo },
  });
  const content = {
    number: 387,
    repository: { nameWithOwner: "cfevans/cfe-drawings" },
    closedByPullRequestsReferences: { nodes: [pr(390, "Closes it")] },
    timelineItems: {
      nodes: [
        { source: pr(388, "Precon in Claude: the current bid round (#387)") },
        { source: pr(388, "Precon in Claude: the current bid round (#387)") },
        { source: pr(389, "Leveling tidy (#3871)") },
        { source: pr(12, "Bids (#387)", "cfevans/cfe-bizdev") },
        { source: { number: 400, title: "an issue, not a PR" } },
        {},
      ],
    },
  };
  expect(itemPullRequests(content).map((entry) => entry.number)).toEqual([390, 388]);
});
