import { expect, it } from "vite-plus/test";

import { checksOutcome, liveCheck, reportedCommit } from "./liveCheck.mjs";

const json = (body) => ({ ok: true, json: async () => body });

function fakeFetch(routes) {
  return async (url) => {
    const hit = Object.entries(routes).find(([path]) => url.endsWith(path));
    return hit ? json(hit[1]) : { ok: false, status: 404, json: async () => ({}) };
  };
}

it("reads the commit a health page reports and sums check runs", () => {
  expect(reportedCommit({ ok: true, commit: "dfd8017bc321" })).toBe("dfd8017bc321");
  expect(reportedCommit({ ok: true, auth: "entra" })).toBeNull();
  expect(checksOutcome([])).toEqual({ checks: null, checksAt: null });
  expect(
    checksOutcome([
      { status: "completed", conclusion: "success", completed_at: "2026-11-30T15:41:38Z" },
    ]),
  ).toEqual({ checks: "success", checksAt: "2026-11-30T15:41:38Z" });
  expect(checksOutcome([{ status: "in_progress" }]).checks).toBe("pending");
  expect(checksOutcome([{ status: "completed", conclusion: "failure" }]).checks).toBe("failure");
});

it("says whether production runs the merged PR", async () => {
  const pull = {
    title: "One card",
    state: "closed",
    merged_at: "2026-11-30T15:33:36Z",
    merge_commit_sha: "aaa",
  };
  const runs = {
    check_runs: [
      { status: "completed", conclusion: "success", completed_at: "2026-11-30T15:41:38Z" },
    ],
  };
  const base = { "/pulls/384": pull, "/commits/aaa/check-runs?per_page=100": runs };
  const check = (routes) =>
    liveCheck({
      repo: "o/r",
      pr: "384",
      health: "https://app/healthz",
      fetchImpl: fakeFetch(routes),
    });

  const live = await check({
    ...base,
    "/healthz": { commit: "bbbbbbb" },
    "/compare/aaa...bbbbbbb": { status: "ahead" },
  });
  expect(live).toMatchObject({
    state: "merged",
    checks: "success",
    live: { commit: "bbbbbbb", includes: true },
  });

  const behind = await check({
    ...base,
    "/healthz": { commit: "ccccccc" },
    "/compare/aaa...ccccccc": { status: "behind" },
  });
  expect(behind.live.includes).toBe(false);

  const noChecks = await check({ "/pulls/384": pull, "/healthz": { ok: true } });
  expect(noChecks).toMatchObject({ state: "merged", checks: null });

  const viaPulls = await check({
    ...base,
    "/healthz": { commit: "ddddddd" },
    "/commits/ddddddd/pulls": [{ merged_at: "2026-11-30T16:30:00Z" }],
  });
  expect(viaPulls.live.includes).toBe(true);

  const same = await check({ ...base, "/healthz": { commit: "aaaaaaa" } });
  expect(same.live.includes).toBe(true);

  const silent = await check({ ...base, "/healthz": { ok: true } });
  expect(silent.live).toEqual({ url: "https://app/healthz", commit: null, includes: null });

  const open = await check({ "/pulls/384": { title: "One card", state: "open", merged_at: null } });
  expect(open).toMatchObject({ state: "open", checks: null });
});
