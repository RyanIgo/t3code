// Is a pull request live? Merged, its checks on main, and whether production runs it: the app's
// health page reports the commit it was built from, compared on GitHub with the PR's merge.

const GITHUB = "https://api.github.com";

/** Production health pages by repo. The hub's data/live-apps.json adds or overrides these. */
export const DEFAULT_LIVE_APPS = {
  "cfevans/cfe-drawings": "https://precon.cfevans.com/healthz",
};

/** The commit a health page reports, under the names apps commonly use. */
export function reportedCommit(health) {
  const value = health?.commit ?? health?.sha ?? health?.gitSha ?? health?.version ?? null;
  return typeof value === "string" && /^[0-9a-f]{7,40}$/i.test(value) ? value : null;
}

/** Check runs on the merge commit, as one outcome and when the last one finished. */
export function checksOutcome(runs) {
  if (runs.length === 0) return { checks: null, checksAt: null };
  const done = runs.filter((run) => run.status === "completed");
  const at =
    done
      .map((run) => run.completed_at)
      .filter(Boolean)
      .toSorted()
      .at(-1) ?? null;
  if (done.length < runs.length) return { checks: "pending", checksAt: at };
  const bad = done.some((run) => !["success", "neutral", "skipped"].includes(run.conclusion));
  return { checks: bad ? "failure" : "success", checksAt: at };
}

export async function liveCheck({ repo, pr, token, health, fetchImpl = fetch }) {
  const gh = async (path) => {
    const response = await fetchImpl(`${GITHUB}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`GitHub ${response.status} for ${path}`);
    return response.json();
  };
  const pull = await gh(`/repos/${repo}/pulls/${pr}`);
  const merged = Boolean(pull.merged_at);
  const result = {
    repo,
    pr,
    title: pull.title ?? "",
    state: merged ? "merged" : pull.state === "closed" ? "closed" : "open",
    mergedAt: pull.merged_at ?? null,
    checks: null,
    checksAt: null,
    live: { url: health ?? null, commit: null, includes: null },
  };
  if (!merged || !pull.merge_commit_sha) return result;
  // A token without the Checks permission can't read them; the rest of the answer still holds.
  const runs = await gh(
    `/repos/${repo}/commits/${pull.merge_commit_sha}/check-runs?per_page=100`,
  ).catch(() => null);
  if (runs) Object.assign(result, checksOutcome(runs.check_runs ?? []));
  if (!health) return result;
  try {
    const response = await fetchImpl(health, { signal: AbortSignal.timeout(8_000) });
    const commit = response.ok ? reportedCommit(await response.json()) : null;
    result.live.commit = commit;
    if (commit) {
      const compare = await gh(`/repos/${repo}/compare/${pull.merge_commit_sha}...${commit}`);
      result.live.includes = compare.status === "identical" || compare.status === "ahead";
    }
  } catch {
    // An unreachable or non-JSON health page leaves the live state unknown.
  }
  return result;
}
